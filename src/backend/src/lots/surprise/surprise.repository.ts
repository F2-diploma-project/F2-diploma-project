import { Pool, PoolClient } from 'pg';
import { surpriseFloor } from './surprise-pricing';

type Db = Pool | PoolClient;

export interface SurpriseMenuItem {
  id: string;
  basePriceMinor: number;
  allergens: string[];
  /** Null when the cost is unknown: the item adds nothing to the pack's floor. */
  costPriceMinor: number | null;
}

/** The surprise columns of a lot; `menuItemIds` is staff-only and never reaches the B2C module. */
export interface SurpriseFields {
  isSurprise: boolean;
  estimatedValueMinor: number | null;
  surpriseHint: string | null;
  estimatedValueManual: boolean;
  priceManual: boolean;
  photoKey: string | null;
  menuItemIds: string[];
  /** «Не в збиток» floor of the pack at today's costs and markup; null without any known cost. */
  priceFloorMinor: number | null;
}

export type FeedSurpriseFields = Pick<SurpriseFields, 'isSurprise' | 'estimatedValueMinor' | 'surpriseHint' | 'photoKey'>;

export interface SurpriseMarks {
  estimatedValueMinor: number;
  surpriseHint: string;
  estimatedValueManual: boolean;
  priceManual: boolean;
}

interface FieldsRow {
  id: string;
  is_surprise: boolean;
  estimated_value_minor: number | null;
  surprise_hint: string | null;
  estimated_value_manual: boolean;
  price_manual: boolean;
  photo_key: string | null;
  menu_item_ids: string[];
  item_costs: (number | null)[];
  min_markup_percent: number;
}

interface ItemRow {
  id: string;
  base_price_minor: number;
  allergens: string[];
  cost_price_minor: number | null;
}

function toItem(row: ItemRow): SurpriseMenuItem {
  return { id: row.id, basePriceMinor: row.base_price_minor, allergens: row.allergens, costPriceMinor: row.cost_price_minor };
}

export const surpriseRepository = {
  /**
   * Locks the venue's menu items in id order (FOR SHARE: they may not be deleted or repriced until commit).
   * Items of another venue are simply not returned, so the caller sees fewer rows than ids.
   */
  async lockMenuItems(client: PoolClient, venueId: string, ids: readonly string[]): Promise<SurpriseMenuItem[]> {
    const result = await client.query<ItemRow>(
      `SELECT id, base_price_minor, allergens, cost_price_minor FROM menu_items
       WHERE venue_id = $1 AND id = ANY($2::uuid[]) ORDER BY id FOR SHARE`,
      [venueId, ids],
    );
    return result.rows.map(toItem);
  },

  /** The lot's current items, locked in id order after the lot itself (the order every writer uses). */
  async lockCurrentItems(client: PoolClient, lotId: string): Promise<SurpriseMenuItem[]> {
    const result = await client.query<ItemRow>(
      `SELECT m.id, m.base_price_minor, m.allergens, m.cost_price_minor FROM lot_surprise_items s
       JOIN menu_items m ON m.venue_id = s.venue_id AND m.id = s.menu_item_id
       WHERE s.lot_id = $1 ORDER BY m.id FOR SHARE OF m`,
      [lotId],
    );
    return result.rows.map(toItem);
  },

  async isSurprise(db: Db, lotId: string): Promise<boolean> {
    const result = await db.query<{ is_surprise: boolean }>('SELECT is_surprise FROM lots WHERE id = $1', [lotId]);
    return result.rows[0]?.is_surprise === true;
  },

  async countItems(db: Db, lotId: string): Promise<number> {
    const result = await db.query<{ n: number }>('SELECT count(*)::int AS n FROM lot_surprise_items WHERE lot_id = $1', [lotId]);
    return result.rows[0]?.n ?? 0;
  },

  async deleteItems(client: PoolClient, lotId: string): Promise<void> {
    await client.query('DELETE FROM lot_surprise_items WHERE lot_id = $1', [lotId]);
  },

  /** The lot row for a photo change, locked; null when it is not this venue's. */
  async lockForPhoto(
    client: PoolClient,
    venueId: string,
    lotId: string,
  ): Promise<{ isSurprise: boolean; fromMenu: boolean; status: string; photoKey: string | null } | null> {
    const result = await client.query<{ is_surprise: boolean; from_menu: boolean; status: string; photo_key: string | null }>(
      'SELECT is_surprise, menu_item_id IS NOT NULL AS from_menu, status, photo_key FROM lots WHERE venue_id = $1 AND id = $2 FOR UPDATE',
      [venueId, lotId],
    );
    const row = result.rows[0];
    return row ? { isSurprise: row.is_surprise, fromMenu: row.from_menu, status: row.status, photoKey: row.photo_key } : null;
  },

  /** A new photo is a change the B2C module must see, so `updated_at` moves; the version does not (no field edit). */
  async setPhoto(client: PoolClient, lotId: string, photoKey: string): Promise<void> {
    await client.query('UPDATE lots SET photo_key = $2, updated_at = clock_timestamp() WHERE id = $1', [lotId, photoKey]);
  },

  async photoKeyOf(db: Db, venueId: string, lotId: string): Promise<string | null> {
    const result = await db.query<{ photo_key: string | null }>('SELECT photo_key FROM lots WHERE venue_id = $1 AND id = $2', [venueId, lotId]);
    return result.rows[0]?.photo_key ?? null;
  },

  /** The own photo of a lot the B2C module can see (not a draft, see `lotsRepository.findPublished`). */
  async publicPhotoKeyOf(db: Db, lotId: string): Promise<string | null> {
    const result = await db.query<{ photo_key: string | null }>(
      "SELECT photo_key FROM lots WHERE id = $1 AND status <> 'draft'",
      [lotId],
    );
    return result.rows[0]?.photo_key ?? null;
  },

  async markSurprise(client: PoolClient, lotId: string, marks: SurpriseMarks): Promise<void> {
    await client.query(
      `UPDATE lots SET is_surprise = true, estimated_value_minor = $2, surprise_hint = $3,
         estimated_value_manual = $4, price_manual = $5, reference_price_minor = NULL
       WHERE id = $1`,
      [lotId, marks.estimatedValueMinor, marks.surpriseHint, marks.estimatedValueManual, marks.priceManual],
    );
  },

  async insertItems(client: PoolClient, venueId: string, lotId: string, menuItemIds: readonly string[]): Promise<void> {
    await client.query(
      `INSERT INTO lot_surprise_items (venue_id, lot_id, menu_item_id) SELECT $1, $2, unnest($3::uuid[])`,
      [venueId, lotId, menuItemIds],
    );
  },

  /** Surprise columns of the given lots, one query for a whole page. */
  async fieldsFor(db: Db, lotIds: readonly string[]): Promise<Map<string, SurpriseFields>> {
    if (lotIds.length === 0) return new Map();
    const result = await db.query<FieldsRow>(
      `SELECT l.id, l.is_surprise, l.estimated_value_minor, l.surprise_hint, l.estimated_value_manual, l.price_manual,
         l.photo_key,
         COALESCE((SELECT array_agg(s.menu_item_id ORDER BY s.menu_item_id) FROM lot_surprise_items s WHERE s.lot_id = l.id),
           '{}') AS menu_item_ids,
         COALESCE((SELECT array_agg(m.cost_price_minor ORDER BY m.id) FROM lot_surprise_items s
           JOIN menu_items m ON m.venue_id = s.venue_id AND m.id = s.menu_item_id WHERE s.lot_id = l.id), '{}') AS item_costs,
         v.min_markup_percent
       FROM lots l JOIN venues v ON v.id = l.venue_id WHERE l.id = ANY($1::uuid[])`,
      [lotIds],
    );
    return new Map(
      result.rows.map((row) => [
        row.id,
        {
          isSurprise: row.is_surprise,
          estimatedValueMinor: row.estimated_value_minor,
          surpriseHint: row.surprise_hint,
          estimatedValueManual: row.estimated_value_manual,
          priceManual: row.price_manual,
          photoKey: row.photo_key,
          menuItemIds: row.menu_item_ids,
          priceFloorMinor: row.is_surprise ? surpriseFloor(row.item_costs, row.min_markup_percent) : null,
        },
      ]),
    );
  },

  /** What the B2C feed may know: no link to the menu items, so the contents stay hidden (PRD 4.4). */
  async feedFieldsFor(db: Db, lotIds: readonly string[]): Promise<Map<string, FeedSurpriseFields>> {
    if (lotIds.length === 0) return new Map();
    const result = await db.query<Omit<FieldsRow, 'menu_item_ids' | 'estimated_value_manual' | 'price_manual'>>(
      `SELECT id, is_surprise, estimated_value_minor, surprise_hint, photo_key FROM lots WHERE id = ANY($1::uuid[])`,
      [lotIds],
    );
    return new Map(
      result.rows.map((row) => [
        row.id,
        {
          isSurprise: row.is_surprise,
          estimatedValueMinor: row.estimated_value_minor,
          surpriseHint: row.surprise_hint,
          photoKey: row.photo_key,
        },
      ]),
    );
  },
};
