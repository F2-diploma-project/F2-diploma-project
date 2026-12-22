import { Inject, Injectable, Logger } from '@nestjs/common';
import { Pool } from 'pg';
import { ApiError } from '../../common/api-error';
import { PG_POOL } from '../../database/database.module';
import { withTransaction } from '../../database/transaction';
import type { LotResponse, VenueLotResponse } from '../lots.dto';
import { LotRecord, lotsRepository } from '../lots.repository';
import { estimateValue, suggestPrice, surpriseDiscountPercent, surpriseName, unionAllergens } from './surprise-pricing';
import { LotWithSurprise, VenueLotWithSurprise, withFeedSurpriseFields, withVenueSurpriseFields } from './surprise-response';
import { CreateSurpriseRequest, SurpriseQuoteResponse } from './surprise.dto';
import { SurpriseMenuItem, surpriseRepository } from './surprise.repository';

/** The smallest price of a surprise: 1 hryvnia (PRD 4.13.8). */
export const SURPRISE_PRICE_MIN = 100;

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

  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  async create(userId: string, venueId: string, body: CreateSurpriseRequest): Promise<LotRecord> {
    const pickupFrom = parseTime(body.pickup_from, 'pickup_from');
    const pickupTo = parseTime(body.pickup_to, 'pickup_to');
    if (pickupTo.getTime() <= pickupFrom.getTime()) {
      throw ApiError.validation([{ field: 'pickup_to', issue: 'pickup_to must be later than pickup_from' }]);
    }

    const lot = await withTransaction(this.pool, async (client) => {
      const items = await this.ownItems(client, userId, venueId, body.menu_item_ids);
      const estimatedValueManual = body.estimated_value_minor !== undefined;
      const priceManual = body.base_price_minor !== undefined;
      const value = body.estimated_value_minor ?? estimateValue(items);
      const price = body.base_price_minor ?? suggestPrice(value, await surpriseDiscountPercent(client, venueId));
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

  /** The suggestion for the wizard; read-only (PRD 4.4, 4.13.1). */
  async quote(userId: string, venueId: string, menuItemIds: string[]): Promise<SurpriseQuoteResponse> {
    return withTransaction(this.pool, async (client) => {
      const items = await this.ownItems(client, userId, venueId, menuItemIds);
      const value = estimateValue(items);
      const discount = await surpriseDiscountPercent(client, venueId);
      const byId = new Map(items.map((item) => [item.id, item]));
      return {
        estimated_value_minor: value,
        suggested_price_minor: suggestPrice(value, discount),
        discount_percent: discount,
        allergens: unionAllergens(menuItemIds.map((id) => byId.get(id) ?? { allergens: [] })),
        menu_items_without_allergens: menuItemIds.filter((id) => (byId.get(id)?.allergens.length ?? 0) === 0),
      };
    });
  }

  /** Locks the venue's items; any id of another venue or none at all is one 404, logged as a probe. */
  private async ownItems(
    client: Parameters<typeof surpriseRepository.lockMenuItems>[0],
    userId: string,
    venueId: string,
    ids: readonly string[],
  ): Promise<SurpriseMenuItem[]> {
    const items = await surpriseRepository.lockMenuItems(client, venueId, ids);
    if (items.length !== ids.length) {
      const found = new Set(items.map((item) => item.id));
      const missing = ids.find((id) => !found.has(id)) ?? '';
      this.logger.warn(JSON.stringify({ event: 'resource.not_found', resource: 'menu_item', id: missing, user_id: userId }));
      throw ApiError.notFound();
    }
    return items;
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
    return lots.map((lot) => withFeedSurpriseFields(lot, fields.get(lot.id)));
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
