import type { ClosingStep } from './domain/closing-discount';
import { Pool, PoolClient } from 'pg';

export const LOT_STATUSES = ['draft', 'active', 'sold_out', 'withdrawn'] as const;
export type LotStatus = (typeof LOT_STATUSES)[number];

type Db = Pool | PoolClient;

export interface BundleItem {
  name: string;
  quantity: number;
}

/** A position in a list ordered by (updated_at, id); `at` keeps the microseconds of updated_at. */
export interface LotPosition {
  at: string;
  id: string;
}

export interface LotRecord {
  id: string;
  venueId: string;
  menuItemId: string | null;
  name: string;
  description: string | null;
  basePriceMinor: number;
  quantity: number;
  pickupFrom: Date;
  pickupTo: Date;
  allergens: string[];
  isBundle: boolean;
  bundleItems: BundleItem[];
  status: LotStatus;
  version: number;
  publishedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  position: LotPosition;
  /** The lot came from the POS stock import (`pos_import_date` is set). */
  fromPos: boolean;
  /** Cost price of the linked menu item; null without a link or a known cost. */
  menuCostPriceMinor: number | null;
  /** Price and photo of the linked menu item: the lot's «звичайна ціна» and photo; null without a link. */
  menuPriceMinor: number | null;
  menuPhotoUrl: string | null;
  /** The venue's minimum markup over the cost (PRD 4.12). */
  minMarkupPercent: number;
  /** «Знижка до закриття» (PRD 6): the menu price the steps are taken off; null for a surprise. */
  referencePriceMinor: number | null;
  /** «Звичайна ціна» of a lot outside the menu, given by the venue; null otherwise (a menu lot has the menu price). */
  ownRegularPriceMinor: number | null;
  /** The lot's own switch of the evening discount. */
  closingDiscount: boolean;
  /** The step applied by the closing-discount job; null until one is applied. */
  closingDiscountPercent: number | null;
  isSurprise: boolean;
  venueTimezone: string;
  /** The venue's schedule; empty while it is switched off. */
  closingSteps: ClosingStep[];
}

export interface FeedVenue {
  id: string;
  name: string;
  address: string;
  latitude: number;
  longitude: number;
}

export interface FeedLotRecord extends LotRecord {
  venue: FeedVenue;
  /** Category of the menu item the lot was made from; null for bundles and unlinked lots. */
  category: string | null;
}

export interface NewLot {
  venueId: string;
  menuItemId: string | null;
  name: string;
  description: string | null;
  basePriceMinor: number;
  quantity: number;
  pickupFrom: Date;
  pickupTo: Date;
  allergens: string[];
  bundleItems: BundleItem[];
  /** The full price of a bundle (PRD 6, FR-CD-03); null otherwise. */
  regularPriceMinor?: number | null;
}

export interface NewPosLot {
  venueId: string;
  menuItemId: string;
  name: string;
  basePriceMinor: number;
  quantity: number;
  pickupFrom: Date;
  pickupTo: Date;
  allergens: string[];
  status: 'draft' | 'active';
  /** Venue local day, `YYYY-MM-DD`. */
  importDate: string;
}

export interface LotFields {
  name: string;
  description: string | null;
  basePriceMinor: number;
  quantity: number;
  pickupFrom: Date;
  pickupTo: Date;
  allergens: string[];
  status: LotStatus;
}

interface LotRow {
  id: string;
  venue_id: string;
  menu_item_id: string | null;
  name: string;
  description: string | null;
  base_price_minor: number;
  quantity: number;
  pickup_from: Date;
  pickup_to: Date;
  allergens: string[];
  is_bundle: boolean;
  bundle_items: BundleItem[];
  status: LotStatus;
  version: number;
  published_at: Date | null;
  created_at: Date;
  updated_at: Date;
  position_at: string;
  from_pos: boolean;
  menu_cost_price_minor: number | null;
  menu_price_minor: number | null;
  menu_photo_url: string | null;
  min_markup_percent: number;
  reference_price_minor: number | null;
  regular_price_minor: number | null;
  closing_discount: boolean;
  closing_discount_percent: number | null;
  is_surprise: boolean;
  venue_timezone: string;
  closing_steps: ClosingStep[];
}

interface FeedLotRow extends LotRow {
  venue_name: string;
  venue_address: string;
  venue_latitude: string;
  venue_longitude: string;
  category_name: string | null;
}

/** Lot columns with the given status expression (the B2C module sees lots of a suspended venue as withdrawn). */
function lotColumns(status: string): string {
  return `
  l.id, l.venue_id, l.menu_item_id, l.name, l.description, l.base_price_minor, l.quantity,
  l.pickup_from, l.pickup_to, l.allergens, l.is_bundle, ${status}, l.version, l.published_at,
  l.created_at, l.updated_at,
  to_char(l.updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS position_at,
  l.pos_import_date IS NOT NULL AS from_pos,
  (SELECT m.cost_price_minor FROM menu_items m WHERE m.venue_id = l.venue_id AND m.id = l.menu_item_id)
    AS menu_cost_price_minor,
  (SELECT m.base_price_minor FROM menu_items m WHERE m.venue_id = l.venue_id AND m.id = l.menu_item_id)
    AS menu_price_minor,
  (SELECT m.photo_url FROM menu_items m WHERE m.venue_id = l.venue_id AND m.id = l.menu_item_id)
    AS menu_photo_url,
  (SELECT pv.min_markup_percent FROM venues pv WHERE pv.id = l.venue_id) AS min_markup_percent,
  l.reference_price_minor, l.regular_price_minor, l.closing_discount, l.closing_discount_percent, l.is_surprise,
  (SELECT pv.timezone FROM venues pv WHERE pv.id = l.venue_id) AS venue_timezone,
  COALESCE(
    (SELECT json_agg(json_build_object('startsAt', to_char(s.starts_at, 'HH24:MI'), 'percent', s.percent) ORDER BY s.starts_at)
     FROM closing_discount_steps s JOIN venues pv ON pv.id = s.venue_id
     WHERE s.venue_id = l.venue_id AND pv.closing_discount_enabled),
    '[]'::json
  ) AS closing_steps,
  COALESCE(
    (SELECT json_agg(json_build_object('name', b.name, 'quantity', b.quantity) ORDER BY b.position)
     FROM lot_bundle_items b WHERE b.lot_id = l.id),
    '[]'::json
  ) AS bundle_items`;
}
const LOT_COLUMNS = lotColumns('l.status');
/** «Ціна меню» of a new lot (FR-CD-03): the full bundle price ($11), the linked menu price, or the lot's own price. */
const REFERENCE_PRICE = `COALESCE($11::integer,
  (SELECT GREATEST(m.base_price_minor, $5) FROM menu_items m WHERE m.venue_id = $1 AND m.id = $2), $5)`;
const REFERENCE_PRICE_POS = `COALESCE((SELECT GREATEST(m.base_price_minor, $4) FROM menu_items m WHERE m.venue_id = $1 AND m.id = $2), $4)`;
/** Needs `venues v` joined: a suspended venue's lots are withdrawn for buyers, whatever their own status. */
const B2C_LOT_COLUMNS = lotColumns("CASE WHEN v.suspended_at IS NULL THEN l.status ELSE 'withdrawn'::lot_status END AS status");

const FEED_COLUMNS = `${B2C_LOT_COLUMNS},
  v.name AS venue_name, v.address AS venue_address,
  v.latitude AS venue_latitude, v.longitude AS venue_longitude,
  (SELECT c.name FROM menu_items m JOIN categories c ON c.venue_id = m.venue_id AND c.id = m.category_id
   WHERE m.venue_id = l.venue_id AND m.id = l.menu_item_id) AS category_name`;

// Fixed SQL text: queries never receive interpolated strings (design doc, section 2.8).
const SELECT_IN_VENUE_FOR_UPDATE = `SELECT ${LOT_COLUMNS} FROM lots l WHERE l.venue_id = $1 AND l.id = $2 FOR UPDATE OF l`;
const SELECT_FOR_ORDER = `SELECT ${B2C_LOT_COLUMNS} FROM lots l JOIN venues v ON v.id = l.venue_id
       WHERE l.id = $1 FOR UPDATE OF l`;
const SELECT_IN_VENUE = `SELECT ${LOT_COLUMNS} FROM lots l WHERE l.venue_id = $1 AND l.id = $2`;
const LIST_IN_VENUE = `SELECT ${LOT_COLUMNS} FROM lots l
       WHERE l.venue_id = $1
         AND ($2::lot_status IS NULL OR l.status = $2::lot_status)
         AND ($3::timestamptz IS NULL OR (l.updated_at, l.id) < ($3::timestamptz, $4::uuid))
       ORDER BY l.updated_at DESC, l.id DESC
       LIMIT $5`;
const FEED_PAGE = `SELECT ${FEED_COLUMNS} FROM lots l JOIN venues v ON v.id = l.venue_id
       WHERE l.status <> 'draft'
         AND ($1::timestamptz IS NOT NULL OR (l.status = 'active' AND v.suspended_at IS NULL))
         AND ($1::timestamptz IS NULL OR l.updated_at > $1::timestamptz)
         AND ($2::timestamptz IS NULL OR (l.updated_at, l.id) > ($2::timestamptz, $3::uuid))
       ORDER BY l.updated_at, l.id
       LIMIT $4`;
const FIND_PUBLISHED = `SELECT ${FEED_COLUMNS} FROM lots l JOIN venues v ON v.id = l.venue_id
       WHERE l.id = $1 AND l.status <> 'draft'`;

function toRecord(row: LotRow): LotRecord {
  return {
    id: row.id,
    venueId: row.venue_id,
    menuItemId: row.menu_item_id,
    name: row.name,
    description: row.description,
    basePriceMinor: row.base_price_minor,
    quantity: row.quantity,
    pickupFrom: row.pickup_from,
    pickupTo: row.pickup_to,
    allergens: row.allergens,
    isBundle: row.is_bundle,
    bundleItems: row.bundle_items,
    status: row.status,
    version: row.version,
    publishedAt: row.published_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    position: { at: row.position_at, id: row.id },
    fromPos: row.from_pos,
    menuCostPriceMinor: row.menu_cost_price_minor,
    menuPriceMinor: row.menu_price_minor,
    menuPhotoUrl: row.menu_photo_url,
    minMarkupPercent: row.min_markup_percent,
    referencePriceMinor: row.reference_price_minor,
    ownRegularPriceMinor: row.regular_price_minor,
    closingDiscount: row.closing_discount,
    closingDiscountPercent: row.closing_discount_percent,
    isSurprise: row.is_surprise,
    venueTimezone: row.venue_timezone,
    closingSteps: row.closing_steps,
  };
}

function toFeedRecord(row: FeedLotRow): FeedLotRecord {
  return {
    ...toRecord(row),
    venue: {
      id: row.venue_id,
      name: row.venue_name,
      address: row.venue_address,
      latitude: Number(row.venue_latitude),
      longitude: Number(row.venue_longitude),
    },
    category: row.category_name,
  };
}

/** SQL of the `lots` module (the only writer of lots, lot_bundle_items and lot_status_history). */
export const lotsRepository = {
  async insert(client: PoolClient, lot: NewLot): Promise<string> {
    const result = await client.query<{ id: string }>(
      `INSERT INTO lots (venue_id, menu_item_id, name, description, base_price_minor, quantity,
                         pickup_from, pickup_to, allergens, is_bundle, reference_price_minor, regular_price_minor)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, ${REFERENCE_PRICE}, CASE WHEN $10 THEN NULL ELSE $11::integer END)
       RETURNING id`,
      [
        lot.venueId,
        lot.menuItemId,
        lot.name,
        lot.description,
        lot.basePriceMinor,
        lot.quantity,
        lot.pickupFrom,
        lot.pickupTo,
        lot.allergens,
        lot.bundleItems.length > 0,
        lot.regularPriceMinor ?? null,
      ],
    );
    const row = result.rows[0];
    if (!row) throw new Error('Lot was not inserted');
    for (const [index, item] of lot.bundleItems.entries()) {
      await client.query('INSERT INTO lot_bundle_items (lot_id, position, name, quantity) VALUES ($1, $2, $3, $4)', [
        row.id,
        index + 1,
        item.name,
        item.quantity,
      ]);
    }
    return row.id;
  },

  /** A lot from the POS stock import, with its day key (venue, menu item, venue local day). */
  async insertFromPos(client: PoolClient, lot: NewPosLot): Promise<string> {
    const result = await client.query<{ id: string }>(
      `INSERT INTO lots (venue_id, menu_item_id, name, base_price_minor, quantity, pickup_from, pickup_to, allergens,
                         status, published_at, pos_import_date, reference_price_minor)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::lot_status, CASE WHEN $9::lot_status = 'active' THEN clock_timestamp() END, $10::date,
               ${REFERENCE_PRICE_POS})
       RETURNING id`,
      [
        lot.venueId,
        lot.menuItemId,
        lot.name,
        lot.basePriceMinor,
        lot.quantity,
        lot.pickupFrom,
        lot.pickupTo,
        lot.allergens,
        lot.status,
        lot.importDate,
      ],
    );
    const row = result.rows[0];
    if (!row) throw new Error('Lot was not inserted');
    return row.id;
  },

  /** The POS lot of the menu item for the venue's day, locked until the end of the transaction. */
  async findPosDayLot(
    client: PoolClient,
    venueId: string,
    menuItemId: string,
    importDate: string,
  ): Promise<{ id: string; status: LotStatus; quantity: number } | null> {
    const result = await client.query<{ id: string; status: LotStatus; quantity: number }>(
      `SELECT id, status, quantity FROM lots
       WHERE venue_id = $1 AND menu_item_id = $2 AND pos_import_date = $3::date FOR UPDATE`,
      [venueId, menuItemId, importDate],
    );
    return result.rows[0] ?? null;
  },

  /** The lot's own switch of the evening discount (FR-CD-06); the version is bumped by `update`. */
  async setClosingDiscount(client: PoolClient, lotId: string, on: boolean): Promise<void> {
    await client.query('UPDATE lots SET closing_discount = $2 WHERE id = $1', [lotId, on]);
  },

  async setQuantity(client: PoolClient, lotId: string, quantity: number): Promise<void> {
    await client.query(`UPDATE lots SET quantity = $2, version = version + 1 WHERE id = $1`, [lotId, quantity]);
  },

  async setQuantityAndStatus(client: PoolClient, lotId: string, quantity: number, status: LotStatus): Promise<void> {
    await client.query(`UPDATE lots SET quantity = $2, status = $3, version = version + 1 WHERE id = $1`, [lotId, quantity, status]);
  },

  /** Pieces of the lot bought and not yet handed out (confirmed, not redeemed orders). */
  async unredeemedQuantity(db: Db, lotId: string): Promise<number> {
    const result = await db.query<{ total: number }>(
      `SELECT COALESCE(SUM(quantity), 0)::int AS total FROM orders WHERE lot_id = $1 AND status = 'confirmed'`,
      [lotId],
    );
    return result.rows[0]?.total ?? 0;
  },

  /** A lot of the venue; `forUpdate` locks the row until the end of the transaction. */
  async findInVenue(db: Db, venueId: string, lotId: string, forUpdate = false): Promise<LotRecord | null> {
    const result = await db.query<LotRow>(
      forUpdate
        ? SELECT_IN_VENUE_FOR_UPDATE
        : SELECT_IN_VENUE,
      [venueId, lotId],
    );
    const row = result.rows[0];
    return row ? toRecord(row) : null;
  },

  /** Whether the B2C module has confirmed at least one order for the lot. */
  async hasOrders(db: Db, lotId: string): Promise<boolean> {
    const result = await db.query<{ exists: boolean }>('SELECT EXISTS (SELECT 1 FROM orders WHERE lot_id = $1) AS exists', [lotId]);
    return result.rows[0]?.exists ?? false;
  },

  /** Any venue's lot, locked until the end of the transaction (a purchase by the B2C module). */
  async findForOrder(client: PoolClient, lotId: string): Promise<LotRecord | null> {
    const result = await client.query<LotRow>(SELECT_FOR_ORDER, [lotId]);
    const row = result.rows[0];
    return row ? toRecord(row) : null;
  },

  /** Venue lots, newest change first, after `after` in that order. */
  async listInVenue(
    db: Db,
    venueId: string,
    status: LotStatus | null,
    after: LotPosition | null,
    limit: number,
  ): Promise<LotRecord[]> {
    const result = await db.query<LotRow>(
      LIST_IN_VENUE,
      [venueId, status, after?.at ?? null, after?.id ?? null, limit],
    );
    return result.rows.map(toRecord);
  },

  /** Writes every editable field and the status, and increments the version (updated_at is set by trigger). */
  async update(client: PoolClient, lotId: string, fields: LotFields, publish: boolean): Promise<void> {
    await client.query(
      `UPDATE lots SET name = $2, description = $3, base_price_minor = $4, quantity = $5,
                       pickup_from = $6, pickup_to = $7, allergens = $8, status = $9,
                       published_at = CASE WHEN $10::boolean THEN clock_timestamp() ELSE published_at END,
                       version = version + 1
       WHERE id = $1`,
      [
        lotId,
        fields.name,
        fields.description,
        fields.basePriceMinor,
        fields.quantity,
        fields.pickupFrom,
        fields.pickupTo,
        fields.allergens,
        fields.status,
        publish,
      ],
    );
  },

  /**
   * Deletes a lot locked by the caller, with its status history; bundle and surprise items go by ON DELETE CASCADE,
   * a Snap & Sell item keeps its history with the link cleared (ON DELETE SET NULL). Returns the own photo's key.
   */
  async delete(client: PoolClient, venueId: string, lotId: string): Promise<{ photoKey: string | null }> {
    await client.query('DELETE FROM lot_status_history WHERE lot_id = $1', [lotId]);
    const result = await client.query<{ photo_key: string | null }>(
      'DELETE FROM lots WHERE venue_id = $1 AND id = $2 RETURNING photo_key',
      [venueId, lotId],
    );
    const row = result.rows[0];
    if (!row) throw new Error('Lot disappeared inside its own transaction');
    return { photoKey: row.photo_key };
  },

  async insertStatusChange(
    client: PoolClient,
    lotId: string,
    from: LotStatus | null,
    to: LotStatus,
    changedBy: string | null,
  ): Promise<void> {
    await client.query(
      'INSERT INTO lot_status_history (lot_id, from_status, to_status, changed_by) VALUES ($1, $2, $3, $4)',
      [lotId, from, to, changedBy],
    );
  },

  /** Lots published (draft → active) by the employee during the venue's current calendar day. */
  async countPublishedToday(db: Db, venueId: string, userId: string): Promise<number> {
    const result = await db.query<{ count: string }>(
      `SELECT count(*) AS count
       FROM lot_status_history h
       JOIN lots l ON l.id = h.lot_id
       JOIN venues v ON v.id = l.venue_id
       WHERE l.venue_id = $1 AND h.changed_by = $2
         AND h.from_status = 'draft' AND h.to_status = 'active'
         AND h.changed_at >= date_trunc('day', now() AT TIME ZONE v.timezone) AT TIME ZONE v.timezone
         AND h.changed_at < (date_trunc('day', now() AT TIME ZONE v.timezone) + interval '1 day') AT TIME ZONE v.timezone`,
      [venueId, userId],
    );
    return Number(result.rows[0]?.count ?? 0);
  },

  /**
   * One feed page, oldest change first. Without `since` only active lots are listed (first sync);
   * with it, every lot that is not a draft and changed strictly after `since`.
   */
  async feedPage(db: Db, since: string | null, after: LotPosition | null, limit: number): Promise<FeedLotRecord[]> {
    const result = await db.query<FeedLotRow>(
      FEED_PAGE,
      [since, after?.at ?? null, after?.id ?? null, limit],
    );
    return result.rows.map(toFeedRecord);
  },

  /** A lot visible to the B2C module (any venue, never a draft). */
  async findPublished(db: Db, lotId: string): Promise<FeedLotRecord | null> {
    const result = await db.query<FeedLotRow>(
      FIND_PUBLISHED,
      [lotId],
    );
    const row = result.rows[0];
    return row ? toFeedRecord(row) : null;
  },

  /** Database clock minus 5 s (contract: a lot committed slightly late lands in the next poll). */
  async feedServerTime(db: Db): Promise<string> {
    const result = await db.query<{ server_time: string }>(
      `SELECT to_char((clock_timestamp() - interval '5 seconds') AT TIME ZONE 'UTC',
                      'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS server_time`,
    );
    const row = result.rows[0];
    if (!row) throw new Error('Server time was not read');
    return row.server_time;
  },
};
