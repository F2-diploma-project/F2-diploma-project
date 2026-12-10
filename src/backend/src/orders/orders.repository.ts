import { Pool, PoolClient } from 'pg';

type Db = Pool | PoolClient;

export type OrderStatus = 'confirmed' | 'redeemed';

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
  };
}

/** SQL of the `orders` module (the only writer of orders and the creator of qr_tokens rows). */
export const ordersRepository = {
  async find(db: Db, orderId: string): Promise<OrderRecord | null> {
    const result = await db.query<OrderRow>(
      `SELECT order_id, venue_id, lot_id, quantity, unit_price_minor, currency, request_hash,
              confirmation_code, remaining_quantity, status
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
                           request_hash, confirmation_code, remaining_quantity)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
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
};
