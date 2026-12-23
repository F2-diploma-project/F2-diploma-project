import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Env } from '../../config/env';
import { Pool, PoolClient } from 'pg';
import { ApiError } from '../../common/api-error';
import { PG_POOL } from '../../database/database.module';
import { withTransaction } from '../../database/transaction';
import type { LotResponse, VenueLotResponse } from '../lots.dto';
import type { StaffRole } from '../../auth/access-policy';
import { LotFields, LotRecord, LotStatus, lotsRepository } from '../lots.repository';
import { estimateValue, suggestPrice, surpriseFloor, surpriseName, unionAllergens, venueSurprisePricing } from './surprise-pricing';
import { LotWithSurprise, VenueLotWithSurprise, withFeedSurpriseFields, withVenueSurpriseFields } from './surprise-response';
import { CreateSurpriseRequest, SurpriseChanges, SurpriseQuoteResponse } from './surprise.dto';
import { SurpriseMenuItem, surpriseRepository } from './surprise.repository';

/** The smallest price of a surprise: 1 hryvnia (PRD 4.13.8). */
export const SURPRISE_PRICE_MIN = 100;

/** The same states a plain lot may be edited in (LotsService). */
const EDITABLE: readonly LotStatus[] = ['draft', 'active'];

function checkPickupWindow(from: Date, to: Date): void {
  if (to.getTime() <= from.getTime()) {
    throw ApiError.validation([{ field: 'pickup_to', issue: 'pickup_to must be later than pickup_from' }]);
  }
}

function parseTime(value: string, field: string): Date {
  const time = new Date(value);
  if (Number.isNaN(time.getTime())) throw ApiError.validation([{ field, issue: `${field} is not a valid date-time` }]);
  return time;
}

/**
 * Surprise lots (PRD 4). Works only through repositories, never through LotsService, so LotsService may depend on it
 * without a cycle (plan R26).
 */
@Injectable()
export class SurpriseService {
  private readonly logger = new Logger('Lots');

  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    private readonly config: ConfigService<Env, true>,
  ) {}

  async create(userId: string, venueId: string, body: CreateSurpriseRequest): Promise<LotRecord> {
    const pickupFrom = parseTime(body.pickup_from, 'pickup_from');
    const pickupTo = parseTime(body.pickup_to, 'pickup_to');
    checkPickupWindow(pickupFrom, pickupTo);

    const lot = await withTransaction(this.pool, async (client) => {
      const items = await this.ownItems(client, userId, venueId, body.menu_item_ids);
      const estimatedValueManual = body.estimated_value_minor !== undefined;
      const priceManual = body.base_price_minor !== undefined;
      const value = body.estimated_value_minor ?? estimateValue(items);
      const price = body.base_price_minor ?? (await this.suggestion(client, venueId, value, items));
      checkPrice(price, value);

      const lotId = await lotsRepository.insert(client, {
        venueId,
        menuItemId: null,
        name: surpriseName(body.surprise_hint),
        description: body.description ?? null,
        basePriceMinor: price,
        quantity: body.quantity,
        pickupFrom,
        pickupTo,
        allergens: unionAllergens(items),
        bundleItems: [],
      });
      await surpriseRepository.markSurprise(client, lotId, {
        estimatedValueMinor: value,
        surpriseHint: body.surprise_hint,
        estimatedValueManual,
        priceManual,
      });
      await surpriseRepository.insertItems(client, venueId, lotId, body.menu_item_ids);
      await lotsRepository.insertStatusChange(client, lotId, null, 'draft', userId);
      const created = await lotsRepository.findInVenue(client, venueId, lotId);
      if (!created) throw new Error('The surprise lot just created is missing');
      return created;
    });
    this.logger.log(JSON.stringify({ event: 'lot.created', lot_id: lot.id, user_id: userId, surprise: true }));
    return lot;
  }

  /** PATCH with a surprise-only field: the lot must be a surprise of this venue (a plain lot cannot become one). */
  async update(userId: string, venueId: string, lotId: string, body: SurpriseChanges): Promise<LotRecord> {
    return withTransaction(this.pool, async (client) => {
      const lot = await lotsRepository.findInVenue(client, venueId, lotId, true);
      if (!lot) throw this.notFound(userId, 'lot', lotId);
      if (!(await surpriseRepository.isSurprise(client, lot.id))) {
        throw ApiError.validation([{ field: 'body', issue: 'surprise fields can be set only on a surprise lot' }]);
      }
      return this.applyUpdate(client, userId, venueId, lot, body);
    });
  }

  /** True when the lot is a surprise; LotsService asks this once the lot row is locked. */
  isSurprise(client: PoolClient, lotId: string): Promise<boolean> {
    return surpriseRepository.isSurprise(client, lotId);
  }

  /**
   * The edit of a surprise, with the lot row already locked (PRD 4.13.7, architecture review §3): items are locked
   * next in id order, allergens are always taken again from the current items, and values not typed by the venue are
   * suggested again. The common fields go through the unchanged lots repository.
   */
  async applyUpdate(client: PoolClient, userId: string, venueId: string, lot: LotRecord, body: SurpriseChanges): Promise<LotRecord> {
    const { version, ...changes } = body;
    const values: unknown[] = Object.values(changes);
    if (values.every((value) => value === undefined)) {
      throw ApiError.validation([{ field: 'body', issue: 'must contain at least one field to change' }]);
    }
    if (!EDITABLE.includes(lot.status)) throw ApiError.invalidStateTransition(lot.status);
    if (lot.version !== version) throw ApiError.versionConflict(version, lot.version);
    const serverOwned = (['name', 'allergens'] as const).filter((field) => changes[field] !== undefined);
    if (serverOwned.length > 0) {
      throw ApiError.validation(serverOwned.map((field) => ({ field, issue: 'is set by the server for a surprise lot' })));
    }
    if (changes.quantity !== undefined && changes.quantity < 1) {
      throw ApiError.validation([{ field: 'quantity', issue: 'must be at least 1' }]);
    }

    const current = (await surpriseRepository.fieldsFor(client, [lot.id])).get(lot.id);
    if (!current?.surpriseHint || current.estimatedValueMinor === null) throw new Error('A surprise lot lost its surprise fields');
    const items = changes.menu_item_ids
      ? await this.ownItems(client, userId, venueId, changes.menu_item_ids)
      : await surpriseRepository.lockCurrentItems(client, lot.id);
    if (items.length === 0) {
      throw ApiError.validation([{ field: 'menu_item_ids', issue: 'the surprise has no menu items left; choose at least one' }]);
    }

    const estimatedValueManual = changes.estimated_value_minor !== undefined || current.estimatedValueManual;
    const priceManual = changes.base_price_minor !== undefined || current.priceManual;
    const value = changes.estimated_value_minor ?? (current.estimatedValueManual ? current.estimatedValueMinor : estimateValue(items));
    const price =
      changes.base_price_minor ?? (current.priceManual ? lot.basePriceMinor : await this.suggestion(client, venueId, value, items));
    checkPrice(price, value);

    const hint = changes.surprise_hint ?? current.surpriseHint;
    const fields: LotFields = {
      name: surpriseName(hint),
      description: changes.description === undefined ? lot.description : changes.description,
      basePriceMinor: price,
      quantity: changes.quantity ?? lot.quantity,
      pickupFrom: changes.pickup_from === undefined ? lot.pickupFrom : parseTime(changes.pickup_from, 'pickup_from'),
      pickupTo: changes.pickup_to === undefined ? lot.pickupTo : parseTime(changes.pickup_to, 'pickup_to'),
      allergens: unionAllergens(items),
      status: lot.status,
    };
    checkPickupWindow(fields.pickupFrom, fields.pickupTo);

    // `value > price` is checked per statement and cannot be deferred, so the write that keeps it true goes first:
    // either the new value is above the old price, or the new price is below the old value (one always holds).
    const marks = { estimatedValueMinor: value, surpriseHint: hint, estimatedValueManual, priceManual };
    if (value > lot.basePriceMinor) {
      await surpriseRepository.markSurprise(client, lot.id, marks);
      await lotsRepository.update(client, lot.id, fields, false);
    } else {
      await lotsRepository.update(client, lot.id, fields, false);
      await surpriseRepository.markSurprise(client, lot.id, marks);
    }
    if (changes.menu_item_ids) {
      await surpriseRepository.deleteItems(client, lot.id);
      await surpriseRepository.insertItems(client, venueId, lot.id, changes.menu_item_ids);
    }
    const updated = await lotsRepository.findInVenue(client, venueId, lot.id);
    if (!updated) throw new Error('Lot disappeared inside its own transaction');
    return updated;
  }

  /** A surprise is published only while it still has menu items to draw from (TC-7.3); plain lots pass. */
  async assertPublishable(client: PoolClient, lotId: string): Promise<void> {
    if ((await surpriseRepository.isSurprise(client, lotId)) && (await surpriseRepository.countItems(client, lotId)) === 0) {
      throw ApiError.validation([{ field: 'menu_item_ids', issue: 'the surprise has no menu items left; choose at least one' }]);
    }
  }

  /** The suggestion for the wizard; read-only (PRD 4.4, 4.13.1). The floor is shown to the admin only (PRD 4.13). */
  async quote(userId: string, venueId: string, menuItemIds: string[], role: StaffRole): Promise<SurpriseQuoteResponse> {
    return withTransaction(this.pool, async (client) => {
      const items = await this.ownItems(client, userId, venueId, menuItemIds);
      const value = estimateValue(items);
      const pricing = await venueSurprisePricing(client, venueId);
      const floor = surpriseFloor(items.map((item) => item.costPriceMinor), pricing.minMarkupPercent);
      const byId = new Map(items.map((item) => [item.id, item]));
      return {
        estimated_value_minor: value,
        suggested_price_minor: suggestPrice(value, pricing.discountPercent, floor),
        discount_percent: pricing.discountPercent,
        allergens: unionAllergens(menuItemIds.map((id) => byId.get(id) ?? { allergens: [] })),
        menu_items_without_allergens: menuItemIds.filter((id) => (byId.get(id)?.allergens.length ?? 0) === 0),
        ...(role === 'admin' ? { price_floor_minor: floor } : {}),
      };
    });
  }

  /** The suggested price for these items: the venue discount, lifted to the pack's «не в збиток» floor. */
  private async suggestion(client: PoolClient, venueId: string, value: number, items: readonly SurpriseMenuItem[]): Promise<number | null> {
    const pricing = await venueSurprisePricing(client, venueId);
    return suggestPrice(value, pricing.discountPercent, surpriseFloor(items.map((item) => item.costPriceMinor), pricing.minMarkupPercent));
  }

  /** Locks the venue's items; any id of another venue or none at all is one 404, logged as a probe. */
  private async ownItems(
    client: PoolClient,
    userId: string,
    venueId: string,
    ids: readonly string[],
  ): Promise<SurpriseMenuItem[]> {
    const items = await surpriseRepository.lockMenuItems(client, venueId, ids);
    if (items.length !== ids.length) {
      const found = new Set(items.map((item) => item.id));
      const missing = ids.find((id) => !found.has(id)) ?? '';
      throw this.notFound(userId, 'menu_item', missing);
    }
    return items;
  }

  /** Another venue's id answers like a missing one, and the attempt goes to the security log. */
  private notFound(userId: string, resource: string, id: string): ApiError {
    this.logger.warn(JSON.stringify({ event: 'resource.not_found', resource, id, user_id: userId }));
    return ApiError.notFound();
  }

  /** Adds the surprise fields to staff responses; one query for the whole list. */
  async decorateVenue(lots: VenueLotResponse[]): Promise<VenueLotWithSurprise[]> {
    const fields = await surpriseRepository.fieldsFor(
      this.pool,
      lots.map((lot) => lot.id),
    );
    return lots.map((lot) => withVenueSurpriseFields(lot, fields.get(lot.id)));
  }

  async decorateVenueOne(lot: VenueLotResponse): Promise<VenueLotWithSurprise> {
    const [decorated] = await this.decorateVenue([lot]);
    if (!decorated) throw new Error('decorateVenue lost a lot');
    return decorated;
  }

  /** Adds the surprise fields to B2C responses, without the menu items. */
  async decorateFeed(lots: LotResponse[]): Promise<LotWithSurprise[]> {
    const fields = await surpriseRepository.feedFieldsFor(
      this.pool,
      lots.map((lot) => lot.id),
    );
    return lots.map((lot) => withFeedSurpriseFields(lot, fields.get(lot.id), this.config.get('PUBLIC_BASE_URL', { infer: true })));
  }
}

/** A suggestion may be impossible (null); a typed price must be from 1 hryvnia and below the value (PRD 4.13.8). */
function checkPrice(price: number | null, value: number): asserts price is number {
  if (price === null) {
    throw ApiError.validation([{ field: 'base_price_minor', issue: 'no price can be suggested for this value; enter a price' }]);
  }
  if (price < SURPRISE_PRICE_MIN) {
    throw ApiError.validation([{ field: 'base_price_minor', issue: `must be at least ${String(SURPRISE_PRICE_MIN)}` }]);
  }
  if (price >= value) {
    throw ApiError.validation([{ field: 'base_price_minor', issue: 'must be less than estimated_value_minor' }]);
  }
}
