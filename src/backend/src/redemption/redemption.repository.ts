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
  expiresAt: Date;
  usedAt: Date | null;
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
  expires_at: Date;
  used_at: Date | null;
}

const PICKUP_SELECT = `SELECT o.order_id, o.confirmation_code, l.name AS lot_name, o.quantity, o.unit_price_minor,
         o.currency, l.pickup_from, l.pickup_to, q.expires_at, q.used_at
  FROM qr_tokens q
  JOIN orders o ON o.order_id = q.order_id
  JOIN lots l ON l.venue_id = o.venue_id AND l.id = o.lot_id`;

// The venue condition is part of every lookup: another venue's order is never read (SRS-FUN-26).
const BY_TOKEN = `${PICKUP_SELECT} WHERE q.token_hash = $1 AND o.venue_id = $2`;
const BY_ORDER = `${PICKUP_SELECT} WHERE q.order_id = $1 AND o.venue_id = $2`;
// Codes are short, so two orders of a venue may share one: the one still waiting, then the newest, wins.
const BY_CODE = `${PICKUP_SELECT} WHERE o.venue_id = $1 AND o.confirmation_code = $2
  ORDER BY (q.used_at IS NULL) DESC, o.created_at DESC LIMIT 1`;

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
    expiresAt: row.expires_at,
    usedAt: row.used_at,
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
   */
  async markUsed(client: PoolClient, orderId: string, allowLate: boolean): Promise<{ usedAt: Date; late: boolean } | null> {
    const result = await client.query<{ used_at: Date; late: boolean }>(
      `UPDATE qr_tokens SET used_at = now()
       WHERE order_id = $1 AND used_at IS NULL AND (expires_at > now() OR $2::boolean)
       RETURNING used_at, expires_at <= used_at AS late`,
      [orderId, allowLate],
    );
    const row = result.rows[0];
    return row ? { usedAt: row.used_at, late: row.late } : null;
  },

  async logRedemption(client: PoolClient, orderId: string, cashierId: string, redeemedAt: Date, late: boolean): Promise<void> {
    await client.query(`UPDATE orders SET status = 'redeemed', updated_at = now() WHERE order_id = $1`, [orderId]);
    await client.query(
      'INSERT INTO redemption_log (order_id, cashier_id, redeemed_at, late) VALUES ($1, $2, $3, $4)',
      [orderId, cashierId, redeemedAt, late],
    );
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
