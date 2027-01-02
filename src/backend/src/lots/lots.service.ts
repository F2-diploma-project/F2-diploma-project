import { Inject, Injectable, Logger } from '@nestjs/common';
import { Pool, PoolClient } from 'pg';
import { catalogRepository } from '../catalog/catalog.repository';
import { ApiError } from '../common/api-error';
import { PG_POOL } from '../database/database.module';
import { withTransaction } from '../database/transaction';
import { lotPrice } from './domain/lot-price';
import { decodeFeedCursor, decodeVenueCursor, encodeFeedCursor, encodeVenueCursor } from './lot-cursor';
import { CreateLotRequest, UpdateLotRequest, VENUE_PAGE_DEFAULT } from './lots.dto';
import { FeedLotRecord, LotFields, LotRecord, LotStatus, lotsRepository } from './lots.repository';
import { SurprisePhotoService } from './surprise/surprise-photo.service';
import { SurpriseService } from './surprise/surprise.service';

export interface Page<T> {
  items: T[];
  nextCursor: string | null;
}

export interface FeedPage extends Page<FeedLotRecord> {
  serverTime: string;
}

/** The fields of a new draft lot; recognition builds it from a recognised dish. */
export interface DraftLotInput {
  /** The menu item the lot is made from; null for a bundle. */
  menuItemId: string | null;
  name: string;
  description: string | null;
  basePriceMinor: number;
  quantity: number;
  pickupFrom: Date;
  pickupTo: Date;
  allergens: string[];
  bundleItems: { name: string; quantity: number }[];
  /** The full price of a bundle (PRD 6, FR-CD-03). */
  regularPriceMinor?: number | null;
}

/** One menu item's leftover for the venue's day, as the POS stock import hands it over. */
export interface PosLotInput {
  menuItemId: string;
  /** Venue local day, `YYYY-MM-DD`. */
  importDate: string;
  /** Whole pieces, at least 1. */
  quantity: number;
  pickupFrom: Date;
  pickupTo: Date;
  /** Active at once (publish immediately) or a draft. */
  publish: boolean;
}

/**
 * created: a new lot; updated: the lot of the day got the new quantity; skipped: the lot of the day has orders or is
 * withdrawn / sold out, so it is left as it is; unchanged: same quantity, or the menu item is gone.
 */
export interface PosLotOutcome {
  outcome: 'created' | 'updated' | 'skipped' | 'unchanged';
  /** The cost floor lifted the price of the new lot. */
  floorApplied: boolean;
  /** The cost floor is above the menu price; the new lot is at the menu price. */
  floorAboveMenu: boolean;
}

/** A Poster stock change for one menu item on the venue's day (stock webhook, PRD 4.13). */
export interface PosStockInput {
  menuItemId: string;
  /** Venue local day, `YYYY-MM-DD`. */
  importDate: string;
  /** Poster leftover after the change, whole pieces; may be negative. */
  valueAbsolute: number;
}

/**
 * updated: the lot got less; unchanged: nothing to lower; skipped: the lot is withdrawn or sold out; none: the item has
 * no POS lot today. `discrepancy`: Poster has fewer pieces than the unredeemed orders of the lot.
 */
export interface PosStockOutcome {
  outcome: 'updated' | 'unchanged' | 'skipped' | 'none';
  discrepancy: boolean;
}

export const FEED_PAGE_DEFAULT = 100;

/** Statuses whose fields may still be changed (contract: PATCH is allowed for draft and active). */
const EDITABLE: readonly LotStatus[] = ['draft', 'active'];

function parseTime(value: string, field: string): Date {
  const time = new Date(value);
  if (Number.isNaN(time.getTime())) throw ApiError.validation([{ field, issue: `${field} is not a valid date-time` }]);
  return time;
}

function checkPickupWindow(from: Date, to: Date): void {
  if (to.getTime() <= from.getTime()) {
    throw ApiError.validation([{ field: 'pickup_to', issue: 'pickup_to must be later than pickup_from' }]);
  }
}

/** A lot made from a menu item costs from 1 kopiyka up to the item's regular price (design doc, AF-01F). */
function checkPriceWithinMenu(lotPrice: number, menuPrice: number): void {
  if (lotPrice > menuPrice) {
    throw ApiError.validation([{ field: 'base_price_minor', issue: `must not exceed the menu price ${String(menuPrice)}` }]);
  }
}

@Injectable()
export class LotsService {
  private readonly logger = new Logger('Lots');

  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    private readonly surprises: SurpriseService,
    private readonly photos: SurprisePhotoService,
  ) {}

  async create(userId: string, venueId: string, body: CreateLotRequest): Promise<LotRecord> {
    const bundleItems = body.bundle_items ?? [];
    const menuItemId = body.menu_item_id ?? null;
    if (menuItemId !== null && bundleItems.length > 0) {
      throw ApiError.validation([{ field: 'menu_item_id', issue: 'a bundle is not linked to a menu item' }]);
    }
    const regularPriceMinor = body.regular_price_minor ?? null;
    if (regularPriceMinor !== null && menuItemId !== null) {
      throw ApiError.validation([{ field: 'regular_price_minor', issue: 'a lot from the menu has the menu price' }]);
    }
    if (regularPriceMinor !== null && regularPriceMinor < body.base_price_minor) {
      throw ApiError.validation([{ field: 'regular_price_minor', issue: 'must not be below base_price_minor' }]);
    }
    const pickupFrom = parseTime(body.pickup_from, 'pickup_from');
    const pickupTo = parseTime(body.pickup_to, 'pickup_to');
    checkPickupWindow(pickupFrom, pickupTo);

    const lot = await withTransaction(this.pool, async (client) => {
      const lotId = await this.createDraft(
        client,
        venueId,
        {
          menuItemId,
          name: body.name,
          description: body.description ?? null,
          basePriceMinor: body.base_price_minor,
          quantity: body.quantity,
          pickupFrom,
          pickupTo,
          allergens: body.allergens ?? [],
          bundleItems: bundleItems.map((item) => ({ name: item.name, quantity: item.quantity })),
          regularPriceMinor,
        },
        userId,
      );
      return this.reload(client, venueId, lotId);
    });
    this.logger.log(JSON.stringify({ event: 'lot.created', lot_id: lot.id, user_id: userId }));
    return lot;
  }

  /**
   * Writes a draft lot inside the caller's transaction and returns its id; commit and rollback are the caller's.
   * Lock order for callers: job, then menu item (locked here), then lot.
   */
  async createDraft(client: PoolClient, venueId: string, draft: DraftLotInput, changedBy: string): Promise<string> {
    if (draft.menuItemId !== null) {
      // Locked until the end of the transaction, so the item cannot be deleted before the lot refers to it.
      const item = await catalogRepository.findItem(client, venueId, draft.menuItemId, true);
      if (!item) throw this.notFound(changedBy, 'menu_item', draft.menuItemId);
      checkPriceWithinMenu(draft.basePriceMinor, item.basePriceMinor);
    }
    const lotId = await lotsRepository.insert(client, { venueId, ...draft });
    await lotsRepository.insertStatusChange(client, lotId, null, 'draft', changedBy);
    return lotId;
  }

  /**
   * The lot of a POS leftover inside the caller's transaction (FR-POS-07, FR-POS-10): one lot per menu item and venue
   * day. A lot of the day without orders gets the new quantity; one with orders, withdrawn or sold out is left as it
   * is; otherwise a new lot priced by «Не в збиток» from the item. Lock order: lot of the day, then menu item.
   */
  async upsertFromPos(client: PoolClient, venueId: string, input: PosLotInput): Promise<PosLotOutcome> {
    const none = { floorApplied: false, floorAboveMenu: false };
    const existing = await lotsRepository.findPosDayLot(client, venueId, input.menuItemId, input.importDate);
    if (existing) {
      if (!EDITABLE.includes(existing.status) || (await lotsRepository.hasOrders(client, existing.id))) {
        return { outcome: 'skipped', ...none };
      }
      if (existing.quantity === input.quantity) return { outcome: 'unchanged', ...none };
      await lotsRepository.setQuantity(client, existing.id, input.quantity);
      return { outcome: 'updated', ...none };
    }
    const item = await catalogRepository.findItem(client, venueId, input.menuItemId, true);
    if (!item) return { outcome: 'unchanged', ...none };
    const pricing = await catalogRepository.venuePricing(client, venueId);
    const price = lotPrice({
      menuPriceMinor: item.basePriceMinor,
      itemDiscountPercent: item.discountPercent,
      venueDiscountPercent: pricing.venueDiscountPercent,
      costPriceMinor: item.costPriceMinor,
      minMarkupPercent: pricing.minMarkupPercent,
    });
    const status = input.publish ? 'active' : 'draft';
    const lotId = await lotsRepository.insertFromPos(client, {
      venueId,
      menuItemId: item.id,
      name: item.name,
      basePriceMinor: price.priceMinor,
      quantity: input.quantity,
      pickupFrom: input.pickupFrom,
      pickupTo: input.pickupTo,
      allergens: item.allergens,
      status,
      importDate: input.importDate,
    });
    await lotsRepository.insertStatusChange(client, lotId, null, status, null);
    return { outcome: 'created', floorApplied: price.floorApplied, floorAboveMenu: price.floorAboveMenu };
  }

  /**
   * A Poster stock change inside the caller's transaction: the POS lot of the day is locked (the same row lock as a
   * purchase, so the two run one after another), and what is available becomes
   * `min(lot, max(poster − unredeemed orders, 0))`. The quantity only goes down; at 0 an active lot is sold out,
   * a draft stays a draft. Withdrawn and sold out lots are left as they are.
   */
  async applyPosStock(client: PoolClient, venueId: string, input: PosStockInput): Promise<PosStockOutcome> {
    const lot = await lotsRepository.findPosDayLot(client, venueId, input.menuItemId, input.importDate);
    if (!lot) return { outcome: 'none', discrepancy: false };
    if (!EDITABLE.includes(lot.status)) return { outcome: 'skipped', discrepancy: false };
    const available = input.valueAbsolute - (await lotsRepository.unredeemedQuantity(client, lot.id));
    const discrepancy = available < 0;
    const quantity = Math.min(lot.quantity, Math.max(available, 0));
    if (quantity >= lot.quantity) return { outcome: 'unchanged', discrepancy };
    const status: LotStatus = lot.status === 'active' && quantity === 0 ? 'sold_out' : lot.status;
    await lotsRepository.setQuantityAndStatus(client, lot.id, quantity, status);
    // The change comes from the POS, not from an employee, so the history has no author.
    if (status !== lot.status) await lotsRepository.insertStatusChange(client, lot.id, lot.status, status, null);
    return { outcome: 'updated', discrepancy };
  }

  async get(userId: string, venueId: string, lotId: string): Promise<LotRecord> {
    const lot = await lotsRepository.findInVenue(this.pool, venueId, lotId);
    if (!lot) throw this.notFound(userId, 'lot', lotId);
    return lot;
  }

  async list(
    venueId: string,
    status: LotStatus | undefined,
    cursor: string | undefined,
    limit = VENUE_PAGE_DEFAULT,
  ): Promise<Page<LotRecord>> {
    const after = cursor === undefined ? null : decodeVenueCursor(cursor);
    const rows = await lotsRepository.listInVenue(this.pool, venueId, status ?? null, after, limit + 1);
    const items = rows.slice(0, limit);
    const last = items.at(-1);
    return { items, nextCursor: rows.length > limit && last ? encodeVenueCursor(last.position) : null };
  }

  /** Optimistic locking: the change applies only on the version the client read. */
  async update(userId: string, venueId: string, lotId: string, body: UpdateLotRequest): Promise<LotRecord> {
    const { version, ...changes } = body;
    const values: unknown[] = Object.values(changes);
    if (values.every((value) => value === undefined)) {
      throw ApiError.validation([{ field: 'body', issue: 'must contain at least one field to change' }]);
    }

    return withTransaction(this.pool, async (client) => {
      const lot = await this.lockForChange(client, userId, venueId, lotId);
      // A surprise keeps its own rules (PRD 4.13.7); its common fields still go through lotsRepository.update.
      if (await this.surprises.isSurprise(client, lot.id)) {
        if (changes.closing_discount !== undefined) {
          throw ApiError.validation([{ field: 'closing_discount', issue: 'a surprise has no closing discount' }]);
        }
        return this.surprises.applyUpdate(client, userId, venueId, lot, body);
      }
      if (!EDITABLE.includes(lot.status)) throw ApiError.invalidStateTransition(lot.status);
      if (lot.version !== version) throw ApiError.versionConflict(version, lot.version);

      const fields: LotFields = {
        name: changes.name ?? lot.name,
        description: changes.description === undefined ? lot.description : changes.description,
        basePriceMinor: changes.base_price_minor ?? lot.basePriceMinor,
        quantity: changes.quantity ?? lot.quantity,
        pickupFrom: changes.pickup_from === undefined ? lot.pickupFrom : parseTime(changes.pickup_from, 'pickup_from'),
        pickupTo: changes.pickup_to === undefined ? lot.pickupTo : parseTime(changes.pickup_to, 'pickup_to'),
        allergens: changes.allergens ?? lot.allergens,
        status: lot.status,
      };
      checkPickupWindow(fields.pickupFrom, fields.pickupTo);
      if (changes.base_price_minor !== undefined && lot.menuItemId !== null) {
        const item = await catalogRepository.findItem(client, venueId, lot.menuItemId);
        // A deleted menu item leaves the lot unlinked (ON DELETE SET NULL), so `item` exists here unless a delete races.
        if (item) checkPriceWithinMenu(fields.basePriceMinor, item.basePriceMinor);
      }
      // An active lot with nothing left is sold out (LotStatus in the contract).
      if (lot.status === 'active' && fields.quantity === 0) fields.status = 'sold_out';

      if (changes.closing_discount !== undefined && changes.closing_discount !== lot.closingDiscount) {
        await lotsRepository.setClosingDiscount(client, lot.id, changes.closing_discount);
      }
      await lotsRepository.update(client, lot.id, fields, false);
      if (fields.status !== lot.status) {
        await lotsRepository.insertStatusChange(client, lot.id, lot.status, fields.status, userId);
      }
      return this.reload(client, venueId, lot.id);
    });
  }

  /** draft → active: needs something to sell and a pickup window that has not ended. */
  async publish(userId: string, venueId: string, lotId: string): Promise<LotRecord> {
    return this.transition(userId, venueId, lotId, 'draft', 'active', async (lot, client) => {
      await this.surprises.assertPublishable(client, lot.id);
      const issues: { field: string; issue: string }[] = [];
      if (lot.quantity < 1) issues.push({ field: 'quantity', issue: 'quantity must be at least 1 to publish' });
      if (lot.pickupTo.getTime() <= Date.now()) {
        issues.push({ field: 'pickup_to', issue: 'pickup window has already ended' });
      }
      if (issues.length > 0) throw ApiError.validation(issues);
    });
  }

  /** active → withdrawn. */
  async withdraw(userId: string, venueId: string, lotId: string): Promise<LotRecord> {
    return this.transition(userId, venueId, lotId, 'active', 'withdrawn', () => undefined);
  }

  /**
   * active → draft (undo of a fresh publication), only while nobody has bought the lot. The lot row stays locked
   * from the order check to the status change, and a purchase locks the same row first, so none can slip in between.
   */
  async unpublish(userId: string, venueId: string, lotId: string): Promise<LotRecord> {
    return this.transition(userId, venueId, lotId, 'active', 'draft', async (lot, client) => {
      if (await lotsRepository.hasOrders(client, lot.id)) throw ApiError.lotHasOrders();
    });
  }

  /**
   * Deletes a draft of the venue (Maria, 2026-12-31). A lot that was ever sold stays: it is needed for orders,
   * receipts and analytics, so anything but a draft is 409. The lot row stays locked from the checks to the delete,
   * and a purchase or a publication locks the same row first. The own photo is removed after the commit.
   */
  async remove(userId: string, venueId: string, lotId: string): Promise<void> {
    const { photoKey } = await withTransaction(this.pool, async (client) => {
      const lot = await this.lockForChange(client, userId, venueId, lotId);
      if (lot.status !== 'draft') throw ApiError.lotNotDraft(lot.status);
      if (await lotsRepository.hasOrders(client, lot.id)) throw ApiError.lotHasOrders();
      return lotsRepository.delete(client, venueId, lot.id);
    });
    if (photoKey !== null) await this.photos.removeFile(photoKey);
    this.logger.log(JSON.stringify({ event: 'lot.deleted', lot_id: lotId, user_id: userId }));
  }

  /** Counter of GET /v1/venue/me/today. */
  countPublishedToday(venueId: string, userId: string): Promise<number> {
    return lotsRepository.countPublishedToday(this.pool, venueId, userId);
  }

  /** One page of the B2C feed; a cursor continues the snapshot its first page started. */
  async feed(updatedSince: string | undefined, cursor: string | undefined, limit = FEED_PAGE_DEFAULT): Promise<FeedPage> {
    const continued = cursor === undefined ? null : decodeFeedCursor(cursor);
    const since =
      continued?.since ?? (updatedSince === undefined ? null : parseTime(updatedSince, 'updated_since').toISOString());
    const serverTime = continued?.serverTime ?? (await lotsRepository.feedServerTime(this.pool));

    const rows = await lotsRepository.feedPage(this.pool, since, continued?.position ?? null, limit + 1);
    const items = rows.slice(0, limit);
    const last = items.at(-1);
    const nextCursor =
      rows.length > limit && last ? encodeFeedCursor({ position: last.position, since, serverTime }) : null;
    return { items, nextCursor, serverTime };
  }

  /** A lot for the B2C module; drafts and unknown ids are both 404 LOT_NOT_FOUND. */
  async getPublished(lotId: string): Promise<FeedLotRecord> {
    const lot = await lotsRepository.findPublished(this.pool, lotId);
    if (!lot) throw ApiError.lotNotFound(lotId);
    return lot;
  }

  /**
   * The lot of a B2C purchase, locked until the end of `client`'s transaction, so concurrent purchases
   * of the same lot run one after another. Drafts are not visible to the B2C module (404 LOT_NOT_FOUND).
   */
  async lockForOrder(client: PoolClient, lotId: string): Promise<LotRecord> {
    const lot = await lotsRepository.findForOrder(client, lotId);
    if (!lot || lot.status === 'draft') throw ApiError.lotNotFound(lotId);
    return lot;
  }

  /** Takes `quantity` units of a lot locked by lockForOrder; the last unit makes it sold out. Returns what is left. */
  async takeForOrder(client: PoolClient, lot: LotRecord, quantity: number): Promise<number> {
    const remaining = lot.quantity - quantity;
    if (remaining < 0) throw new Error('Lot quantity would become negative');
    const status: LotStatus = remaining === 0 ? 'sold_out' : lot.status;
    await lotsRepository.update(client, lot.id, { ...lot, quantity: remaining, status }, false);
    // A sale is made by the marketplace, not by an employee, so the history has no author.
    if (status !== lot.status) await lotsRepository.insertStatusChange(client, lot.id, lot.status, status, null);
    return remaining;
  }

  private async transition(
    userId: string,
    venueId: string,
    lotId: string,
    from: LotStatus,
    to: LotStatus,
    check: (lot: LotRecord, client: PoolClient) => void | Promise<void>,
  ): Promise<LotRecord> {
    const lot = await withTransaction(this.pool, async (client) => {
      const current = await this.lockForChange(client, userId, venueId, lotId);
      if (current.status !== from) throw ApiError.invalidStateTransition(current.status, to);
      await check(current, client);
      await lotsRepository.update(client, current.id, { ...current, status: to }, to === 'active');
      await lotsRepository.insertStatusChange(client, current.id, from, to, userId);
      return this.reload(client, venueId, current.id);
    });
    this.logger.log(JSON.stringify({ event: 'lot.status_changed', lot_id: lot.id, from, to, user_id: userId }));
    return lot;
  }

  private async lockForChange(client: PoolClient, userId: string, venueId: string, lotId: string): Promise<LotRecord> {
    const lot = await lotsRepository.findInVenue(client, venueId, lotId, true);
    if (!lot) throw this.notFound(userId, 'lot', lotId);
    return lot;
  }

  private async reload(client: PoolClient, venueId: string, lotId: string): Promise<LotRecord> {
    const lot = await lotsRepository.findInVenue(client, venueId, lotId);
    if (!lot) throw new Error('Lot disappeared inside its own transaction');
    return lot;
  }

  /** Another venue's id answers like a missing one, and the attempt goes to the security log. */
  private notFound(userId: string, resource: string, id: string): ApiError {
    this.logger.warn(JSON.stringify({ event: 'resource.not_found', resource, id, user_id: userId }));
    return ApiError.notFound();
  }
}
