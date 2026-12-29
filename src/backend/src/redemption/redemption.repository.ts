import { Pool, PoolClient } from 'pg';

type Db = Pool | PoolClient;

/** An order of the venue as the cashier sees it, with the state of its QR token. */
export interface PickupOrder {
  orderId: string;
  confirmationCode: string;
  lotName: string;
  quantity: number;
  unitPriceMinor: number;
  currency: string;
  pickupFrom: Date;
  pickupTo: Date;
  /** By the database clock: the lot's current pickup window has ended. */
  expired: boolean;
  usedAt: Date | null;
  lotId: string;
  photoKey: string | null;
  isSurprise: boolean;
  surpriseHint: string | null;
  refunded: boolean;
}

interface PickupRow {
  order_id: string;
  confirmation_code: string;
  lot_name: string;
  quantity: number;
  unit_price_minor: number;
  currency: string;
  pickup_from: Date;
  pickup_to: Date;
  expired: boolean;
  used_at: Date | null;
  lot_id: string;
  photo_key: string | null;
  is_surprise: boolean;
  surprise_hint: string | null;
  refunded: boolean;
}

const PICKUP_SELECT = `SELECT o.order_id, o.confirmation_code, l.name AS lot_name, o.quantity, o.unit_price_minor,
         o.currency, l.pickup_from, l.pickup_to, l.pickup_to <= now() AS expired, q.used_at,
         l.id AS lot_id, l.photo_key, l.is_surprise, l.surprise_hint, o.status = 'refunded' AS refunded
  FROM qr_tokens q
  JOIN orders o ON o.order_id = q.order_id
  JOIN lots l ON l.venue_id = o.venue_id AND l.id = o.lot_id`;

// The venue condition is part of every lookup: another venue's order is never read (SRS-FUN-26).
const BY_TOKEN = `${PICKUP_SELECT} WHERE q.token_hash = $1 AND o.venue_id = $2`;
const BY_ORDER = `${PICKUP_SELECT} WHERE q.order_id = $1 AND o.venue_id = $2`;
// A code is unique in its venue (orders_venue_code_key), so lookup and redeem name the same order.
const BY_CODE = `${PICKUP_SELECT} WHERE o.venue_id = $1 AND o.confirmation_code = $2`;

function toPickupOrder(row: PickupRow): PickupOrder {
  return {
    orderId: row.order_id,
    confirmationCode: row.confirmation_code,
    lotName: row.lot_name,
    quantity: row.quantity,
    unitPriceMinor: row.unit_price_minor,
    currency: row.currency,
    pickupFrom: row.pickup_from,
    pickupTo: row.pickup_to,
    expired: row.expired,
    usedAt: row.used_at,
    lotId: row.lot_id,
    photoKey: row.photo_key,
    isSurprise: row.is_surprise,
    surpriseHint: row.surprise_hint,
    refunded: row.refunded,
  };
}

async function one(db: Db, sql: string, params: unknown[]): Promise<PickupOrder | null> {
  const result = await db.query<PickupRow>(sql, params);
  const row = result.rows[0];
  return row ? toPickupOrder(row) : null;
}

/** SQL of the `redemption` module (the only writer of redemption_log and of qr_tokens.used_at). */
export const redemptionRepository = {
  findByToken: (db: Db, venueId: string, tokenHash: Buffer) => one(db, BY_TOKEN, [tokenHash, venueId]),
  findByCode: (db: Db, venueId: string, code: string) => one(db, BY_CODE, [venueId, code]),
  findByOrder: (db: Db, venueId: string, orderId: string) => one(db, BY_ORDER, [orderId, venueId]),

  /**
   * Check and redemption in one statement: a concurrent transaction waits for the row lock, re-evaluates
   * `used_at IS NULL` and changes nothing (design doc, section 2.3.3.2). Null when the token is used or expired.
   * The deadline is the lot's current pickup_to, so a window the venue moved after the sale applies.
   */
  /** The first lock of a give-out: the order row, so a refund in progress finishes first (PRD 6.13). */
  async lockOrder(client: PoolClient, orderId: string): Promise<{ refunded: boolean } | null> {
    const result = await client.query<{ refunded: boolean }>(
      `SELECT status = 'refunded' AS refunded FROM orders WHERE order_id = $1 FOR UPDATE`,
      [orderId],
    );
    return result.rows[0] ?? null;
  },

  /**
   * The hand-over time by the database clock: now() online; offline the phone's time, a future one taken as now().
   * Null when it is before the purchase or more than 24 hours back (FR-8.19).
   */
  async handOverTime(client: PoolClient, orderId: string, handedOverAt: Date | null): Promise<Date | null> {
    const result = await client.query<{ at: Date | null }>(
      `SELECT CASE WHEN $2::timestamptz IS NULL THEN now()
                   WHEN LEAST($2::timestamptz, now()) >= GREATEST(o.purchased_at, now() - interval '24 hours') THEN LEAST($2::timestamptz, now())
              END AS at
       FROM orders o WHERE o.order_id = $1`,
      [orderId, handedOverAt],
    );
    return result.rows[0]?.at ?? null;
  },

  /** `at` is the hand-over time from handOverTime: lateness is judged by it, not by the arrival time. */
  async markUsed(client: PoolClient, orderId: string, allowLate: boolean, at: Date): Promise<{ usedAt: Date; late: boolean } | null> {
    const result = await client.query<{ used_at: Date; late: boolean }>(
      `UPDATE qr_tokens q SET used_at = $3
       FROM orders o JOIN lots l ON l.venue_id = o.venue_id AND l.id = o.lot_id
       WHERE q.order_id = $1 AND o.order_id = q.order_id
         AND q.used_at IS NULL AND (l.pickup_to > $3 OR $2::boolean)
       RETURNING q.used_at, l.pickup_to <= q.used_at AS late`,
      [orderId, allowLate, at],
    );
    const row = result.rows[0];
    return row ? { usedAt: row.used_at, late: row.late } : null;
  },

  async logRedemption(
    client: PoolClient,
    orderId: string,
    cashierId: string,
    redeemedAt: Date,
    late: boolean,
    action: { clientActionId: string | null; offline: boolean },
  ): Promise<void> {
    await client.query(`UPDATE orders SET status = 'redeemed', updated_at = now() WHERE order_id = $1 AND status = 'confirmed'`, [orderId]);
    // received_at is the server's arrival time (default now()); online it equals redeemed_at.
    await client.query(
      'INSERT INTO redemption_log (order_id, cashier_id, redeemed_at, late, client_action_id, offline) VALUES ($1, $2, $3, $4, $5, $6)',
      [orderId, cashierId, redeemedAt, late, action.clientActionId, action.offline],
    );
  },

  /** The venue's network, if any: its cached figures include this venue's (PRD 7). */
  async networkOf(db: Db, venueId: string): Promise<string | null> {
    const result = await db.query<{ network_id: string | null }>('SELECT network_id FROM venues WHERE id = $1', [venueId]);
    return result.rows[0]?.network_id ?? null;
  },

  /** The give-out recorded under the staff app's action key, if any (PRD 8, FR-8.17). */
  async findByActionKey(db: Db, clientActionId: string): Promise<{ orderId: string; cashierId: string; redeemedAt: Date; late: boolean } | null> {
    const result = await db.query<{ order_id: string; cashier_id: string; redeemed_at: Date; late: boolean }>(
      'SELECT order_id, cashier_id, redeemed_at, late FROM redemption_log WHERE client_action_id = $1',
      [clientActionId],
    );
    const row = result.rows[0];
    return row ? { orderId: row.order_id, cashierId: row.cashier_id, redeemedAt: row.redeemed_at, late: row.late } : null;
  },

  /** Orders the employee gave out during the venue's current calendar day. */
  async countRedeemedToday(db: Db, venueId: string, userId: string): Promise<number> {
    const result = await db.query<{ count: string }>(
      `SELECT count(*) AS count
       FROM redemption_log r
       JOIN orders o ON o.order_id = r.order_id
       JOIN venues v ON v.id = o.venue_id
       WHERE o.venue_id = $1 AND r.cashier_id = $2
         AND r.redeemed_at >= date_trunc('day', now() AT TIME ZONE v.timezone) AT TIME ZONE v.timezone
         AND r.redeemed_at < (date_trunc('day', now() AT TIME ZONE v.timezone) + interval '1 day') AT TIME ZONE v.timezone`,
      [venueId, userId],
    );
    return Number(result.rows[0]?.count ?? 0);
  },
};
