import { Pool, PoolClient } from 'pg';

type Db = Pool | PoolClient;

export type OrderStatus = 'confirmed' | 'redeemed' | 'refunded';

export interface OrderRecord {
  orderId: string;
  venueId: string;
  lotId: string;
  quantity: number;
  unitPriceMinor: number;
  currency: string;
  requestHash: Buffer;
  confirmationCode: string;
  remainingQuantity: number;
  status: OrderStatus;
  /** The B2C API key that confirmed the order; null for an old order whose creator is unknown. */
  apiKeyId: string | null;
}

export interface NewOrder extends Omit<OrderRecord, 'status'> {
  purchasedAt: Date;
  tokenHash: Buffer;
}

interface OrderRow {
  order_id: string;
  venue_id: string;
  lot_id: string;
  quantity: number;
  unit_price_minor: number;
  currency: string;
  request_hash: Buffer;
  confirmation_code: string;
  remaining_quantity: number;
  status: OrderStatus;
  api_key_id: string | null;
}

function toRecord(row: OrderRow): OrderRecord {
  return {
    orderId: row.order_id,
    venueId: row.venue_id,
    lotId: row.lot_id,
    quantity: row.quantity,
    unitPriceMinor: row.unit_price_minor,
    currency: row.currency,
    requestHash: row.request_hash,
    confirmationCode: row.confirmation_code,
    remainingQuantity: row.remaining_quantity,
    status: row.status,
    apiKeyId: row.api_key_id,
  };
}

/** An order as the venue's staff sees it: no confirmation code, no token. */
export interface VenueOrderRecord {
  orderId: string;
  lotName: string;
  quantity: number;
  unitPriceMinor: number;
  currency: string;
  pickupFrom: Date;
  pickupTo: Date;
  purchasedAt: Date;
  status: OrderStatus;
  redeemedAt: Date | null;
  refundedAt: Date | null;
  today: boolean;
  expired: boolean;
  lotId: string;
  photoKey: string | null;
  /** Only in the list of orders awaiting pickup: the offline check is computed from these, never sent as is. */
  secrets?: { confirmationCode: string; tokenHash: Buffer | null };
}

interface VenueOrderRow {
  order_id: string;
  lot_name: string;
  quantity: number;
  unit_price_minor: number;
  currency: string;
  pickup_from: Date;
  pickup_to: Date;
  purchased_at: Date;
  status: OrderStatus;
  used_at: Date | null;
  refunded_at: Date | null;
  today: boolean;
  expired: boolean;
  lot_id: string;
  photo_key: string | null;
  confirmation_code?: string;
  token_hash?: Buffer | null;
}

// "Today" is the venue's own day (venues.timezone): the window overlaps it when it starts before the next local midnight.
const VENUE_ORDER_SELECT = `SELECT o.order_id, l.name AS lot_name, o.quantity, o.unit_price_minor, o.currency,
         l.pickup_from, l.pickup_to, o.purchased_at, o.status, q.used_at, o.refunded_at,
         l.pickup_from < (date_trunc('day', now() AT TIME ZONE v.timezone) + interval '1 day') AT TIME ZONE v.timezone AS today,
         l.pickup_to <= now() AS expired, l.id AS lot_id, l.photo_key
  FROM orders o
  JOIN lots l ON l.venue_id = o.venue_id AND l.id = o.lot_id
  JOIN venues v ON v.id = o.venue_id
  LEFT JOIN qr_tokens q ON q.order_id = o.order_id`;

function toVenueOrder(row: VenueOrderRow): VenueOrderRecord {
  return {
    orderId: row.order_id,
    lotName: row.lot_name,
    quantity: row.quantity,
    unitPriceMinor: row.unit_price_minor,
    currency: row.currency,
    pickupFrom: row.pickup_from,
    pickupTo: row.pickup_to,
    purchasedAt: row.purchased_at,
    status: row.status,
    redeemedAt: row.used_at,
    refundedAt: row.refunded_at,
    today: row.today,
    expired: row.expired,
    lotId: row.lot_id,
    photoKey: row.photo_key,
    ...(row.confirmation_code === undefined ? {} : { secrets: { confirmationCode: row.confirmation_code, tokenHash: row.token_hash ?? null } }),
  };
}

/** SQL of the `orders` module (the only writer of orders and the creator of qr_tokens rows). */
export const ordersRepository = {
  async find(db: Db, orderId: string): Promise<OrderRecord | null> {
    const result = await db.query<OrderRow>(
      `SELECT order_id, venue_id, lot_id, quantity, unit_price_minor, currency, request_hash,
              confirmation_code, remaining_quantity, status, api_key_id
       FROM orders WHERE order_id = $1`,
      [orderId],
    );
    const row = result.rows[0];
    return row ? toRecord(row) : null;
  },

  /** The order and its QR token; a duplicate order_id fails with a unique violation. */
  async insert(client: PoolClient, order: NewOrder): Promise<void> {
    await client.query(
      `INSERT INTO orders (order_id, venue_id, lot_id, quantity, unit_price_minor, currency, purchased_at,
                           request_hash, confirmation_code, remaining_quantity, api_key_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
      [
        order.orderId,
        order.venueId,
        order.lotId,
        order.quantity,
        order.unitPriceMinor,
        order.currency,
        order.purchasedAt,
        order.requestHash,
        order.confirmationCode,
        order.remainingQuantity,
        order.apiKeyId,
      ],
    );
    await client.query('INSERT INTO qr_tokens (order_id, token_hash) VALUES ($1, $2)', [order.orderId, order.tokenHash]);
  },

  async isCodeTaken(client: PoolClient, venueId: string, code: string): Promise<boolean> {
    const result = await client.query('SELECT 1 FROM orders WHERE venue_id = $1 AND confirmation_code = $2', [
      venueId,
      code,
    ]);
    return result.rowCount !== 0;
  },

  /**
   * The venue's orders awaiting pickup whose window has not ended before the start of the venue's day
   * (staff list "Очікують видачі" and new-order polling). Ordered: open windows by pickup_from, then expired.
   * The code and the token hash are selected only to compute the offline check (PRD 8): the list never carries them.
   */
  async listAwaitingForVenue(db: Db, venueId: string, limit: number): Promise<VenueOrderRecord[]> {
    const result = await db.query<VenueOrderRow>(
      `${VENUE_ORDER_SELECT.replace('SELECT ', 'SELECT o.confirmation_code, q.token_hash, ')}
       WHERE o.venue_id = $1 AND o.status = 'confirmed'
         AND l.pickup_to >= date_trunc('day', now() AT TIME ZONE v.timezone) AT TIME ZONE v.timezone
       ORDER BY (l.pickup_to <= now()), l.pickup_from, o.purchased_at, o.order_id
       LIMIT $2`,
      [venueId, limit],
    );
    return result.rows.map(toVenueOrder);
  },

  /** The order row, locked for the refund (the first lock of that transaction); null for another venue's order. */
  async lockForRefund(client: PoolClient, venueId: string, orderId: string): Promise<{ status: OrderStatus } | null> {
    const result = await client.query<{ status: OrderStatus }>(
      'SELECT status FROM orders WHERE venue_id = $1 AND order_id = $2 FOR UPDATE',
      [venueId, orderId],
    );
    return result.rows[0] ?? null;
  },

  async markRefunded(client: PoolClient, orderId: string, userId: string): Promise<void> {
    await client.query(
      `UPDATE orders SET status = 'refunded', refunded_at = now(), refunded_by = $2, updated_at = now() WHERE order_id = $1`,
      [orderId, userId],
    );
  },

  /** One order of the venue in any status (order details); another venue's order reads as missing. */
  async findForVenue(db: Db, venueId: string, orderId: string): Promise<VenueOrderRecord | null> {
    const result = await db.query<VenueOrderRow>(`${VENUE_ORDER_SELECT} WHERE o.venue_id = $1 AND o.order_id = $2`, [venueId, orderId]);
    const row = result.rows[0];
    return row ? toVenueOrder(row) : null;
  },
};
