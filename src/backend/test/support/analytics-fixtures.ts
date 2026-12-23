import { randomBytes, randomUUID } from 'node:crypto';
import type { Pool } from 'pg';

/** Lots and orders written straight into the tables, so analytics tests control every timestamp. */

export interface LotSeed {
  venueId: string;
  name?: string;
  priceMinor?: number;
  /** What is left on the lot now (after the orders below). */
  quantity: number;
  status?: 'draft' | 'active' | 'sold_out' | 'withdrawn';
  pickupFrom: Date;
  pickupTo: Date;
  menuItemId?: string;
  /** A surprise lot (PRD 4): its category hint, estimated value and, optionally, its pack photo key. */
  surprise?: { hint: string; valueMinor: number; photoKey?: string };
}

/** A menu item (with its own category) whose photo lots made from it show. */
export async function insertMenuItem(pool: Pool, venueId: string, photoUrl: string | null): Promise<string> {
  const category = await pool.query<{ id: string }>(`INSERT INTO categories (venue_id, name) VALUES ($1, $2) RETURNING id`, [venueId, `Категорія ${randomUUID()}`]);
  const result = await pool.query<{ id: string }>(
    `INSERT INTO menu_items (venue_id, category_id, name, base_price_minor, photo_url) VALUES ($1, $2, 'Страва', 5000, $3) RETURNING id`,
    [venueId, category.rows[0]?.id, photoUrl],
  );
  const row = result.rows[0];
  if (!row) throw new Error('Menu item was not created');
  return row.id;
}

export async function insertLot(pool: Pool, seed: LotSeed): Promise<string> {
  const status = seed.status ?? 'active';
  const result = await pool.query<{ id: string }>(
    `INSERT INTO lots (venue_id, name, base_price_minor, quantity, pickup_from, pickup_to, status, published_at, menu_item_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7::lot_status, CASE WHEN $7::lot_status = 'draft' THEN NULL ELSE $5::timestamptz END, $8) RETURNING id`,
    [seed.venueId, seed.name ?? 'Круасан з маслом', seed.priceMinor ?? 5000, seed.quantity, seed.pickupFrom, seed.pickupTo, status, seed.menuItemId ?? null],
  );
  const row = result.rows[0];
  if (!row) throw new Error('Lot was not created');
  if (seed.surprise) {
    await pool.query(
      'UPDATE lots SET is_surprise = true, surprise_hint = $2, estimated_value_minor = $3, photo_key = $4 WHERE id = $1',
      [row.id, seed.surprise.hint, seed.surprise.valueMinor, seed.surprise.photoKey ?? null],
    );
  }
  return row.id;
}

export interface OrderSeed {
  venueId: string;
  lotId: string;
  quantity: number;
  unitPriceMinor: number;
  purchasedAt: Date;
  /** Set to give the order out: it becomes `redeemed` with a redemption_log row by this cashier. */
  redeemed?: { at: Date; cashierId: string };
}

export async function insertOrder(pool: Pool, seed: OrderSeed): Promise<string> {
  const orderId = randomUUID();
  await pool.query(
    `INSERT INTO orders (order_id, venue_id, lot_id, quantity, unit_price_minor, currency, purchased_at, request_hash,
       confirmation_code, remaining_quantity, status)
     VALUES ($1, $2, $3, $4, $5, 'UAH', $6, $7, $8, 0, $9)`,
    [
      orderId,
      seed.venueId,
      seed.lotId,
      seed.quantity,
      seed.unitPriceMinor,
      seed.purchasedAt,
      randomBytes(32),
      randomBytes(4).toString('hex').toUpperCase(),
      seed.redeemed ? 'redeemed' : 'confirmed',
    ],
  );
  if (seed.redeemed) {
    await pool.query('INSERT INTO redemption_log (order_id, cashier_id, redeemed_at) VALUES ($1, $2, $3)', [
      orderId,
      seed.redeemed.cashierId,
      seed.redeemed.at,
    ]);
  }
  return orderId;
}

/** Midnight that starts the venue's local day `daysAgo` days back, as an instant. */
export async function venueMidnight(pool: Pool, timezone: string, daysAgo = 0): Promise<Date> {
  const result = await pool.query<{ at: Date }>(
    `SELECT (((now() AT TIME ZONE $1)::date - $2::int)::timestamp AT TIME ZONE $1) AS at`,
    [timezone, daysAgo],
  );
  const row = result.rows[0];
  if (!row) throw new Error('No midnight');
  return row.at;
}

export const SECOND = 1000;
export const HOUR = 60 * 60 * SECOND;
export const DAY = 24 * HOUR;
