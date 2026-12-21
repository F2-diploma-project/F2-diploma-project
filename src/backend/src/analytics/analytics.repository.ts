import { Inject, Injectable } from '@nestjs/common';
import type { Pool } from 'pg';
import { ApiError } from '../common/api-error';
import { PG_POOL } from '../database/database.module';
import type { LotPosition } from '../lots/lots.repository';

export interface DaySales {
  date: string;
  revenueMinor: number;
  itemsCount: number;
}

export interface SalesTotals {
  from: Date;
  to: Date;
  revenueMinor: number;
  itemsCount: number;
}

export interface SaleRow {
  orderId: string;
  lotName: string;
  quantity: number;
  unitPriceMinor: number;
  purchasedAt: Date;
  pickupTo: Date;
  redeemedAt: Date | null;
  pickupEnded: boolean;
  position: LotPosition;
}

/** Orders bought on venue-local days $2…$3 (both included) of venue $1. */
const IN_PERIOD = `o.venue_id = $1
  AND o.purchased_at >= ($2::date::timestamp AT TIME ZONE v.timezone)
  AND o.purchased_at < (($3::date + 1)::timestamp AT TIME ZONE v.timezone)`;

/** Read-only SQL over orders and lots; days are the venue's own (venues.timezone). */
@Injectable()
export class AnalyticsRepository {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  /** Orders bought from the venue-local midnight `days - 1` days ago until now. */
  async salesSince(venueId: string, days: number): Promise<SalesTotals> {
    const result = await this.pool.query<{ from_at: Date; to_at: Date; revenue: string; items: string }>(
      `WITH bounds AS (
         SELECT (((now() AT TIME ZONE timezone)::date - $2::int)::timestamp AT TIME ZONE timezone) AS from_at, now() AS to_at
         FROM venues WHERE id = $1
       )
       SELECT b.from_at, b.to_at,
              COALESCE(sum(o.quantity::bigint * o.unit_price_minor), 0)::text AS revenue,
              COALESCE(sum(o.quantity), 0)::text AS items
       FROM bounds b
       LEFT JOIN orders o ON o.venue_id = $1 AND o.purchased_at >= b.from_at AND o.purchased_at <= b.to_at
       GROUP BY b.from_at, b.to_at`,
      [venueId, days - 1],
    );
    const row = result.rows[0];
    if (!row) throw ApiError.unauthorized();
    return { from: row.from_at, to: row.to_at, revenueMinor: Number(row.revenue), itemsCount: Number(row.items) };
  }

  /** Sales of each venue-local day from `from` to `to` (both included), zeros for days without sales. */
  async salesByDay(venueId: string, from: string, to: string): Promise<DaySales[]> {
    const result = await this.pool.query<{ date: string; revenue: string; items: string }>(
      `SELECT to_char(d.day, 'YYYY-MM-DD') AS date,
              COALESCE(sum(o.quantity::bigint * o.unit_price_minor), 0)::text AS revenue,
              COALESCE(sum(o.quantity), 0)::text AS items
       FROM venues v
       CROSS JOIN generate_series($2::date, $3::date, interval '1 day') AS d(day)
       LEFT JOIN orders o ON o.venue_id = v.id
         AND o.purchased_at >= (d.day::date::timestamp AT TIME ZONE v.timezone)
         AND o.purchased_at < ((d.day::date + 1)::timestamp AT TIME ZONE v.timezone)
       WHERE v.id = $1
       GROUP BY d.day
       ORDER BY d.day`,
      [venueId, from, to],
    );
    return result.rows.map((row) => ({ date: row.date, revenueMinor: Number(row.revenue), itemsCount: Number(row.items) }));
  }

  async salesTotals(venueId: string, from: string, to: string): Promise<{ ordersCount: number; itemsCount: number; revenueMinor: number }> {
    const result = await this.pool.query<{ orders: string; items: string; revenue: string }>(
      `SELECT count(*)::text AS orders, COALESCE(sum(o.quantity), 0)::text AS items,
              COALESCE(sum(o.quantity::bigint * o.unit_price_minor), 0)::text AS revenue
       FROM orders o JOIN venues v ON v.id = o.venue_id
       WHERE ${IN_PERIOD}`,
      [venueId, from, to],
    );
    const row = result.rows[0];
    return { ordersCount: Number(row?.orders ?? 0), itemsCount: Number(row?.items ?? 0), revenueMinor: Number(row?.revenue ?? 0) };
  }

  /** One page of the journal, newest first, ordered by (purchased_at, order_id) descending; `after` continues a page. */
  async salesPage(venueId: string, from: string, to: string, after: LotPosition | null, limit: number): Promise<SaleRow[]> {
    const result = await this.pool.query<{
      order_id: string;
      lot_name: string;
      quantity: number;
      unit_price_minor: number;
      purchased_at: Date;
      pickup_to: Date;
      redeemed_at: Date | null;
      pickup_ended: boolean;
      position_at: string;
    }>(
      `SELECT o.order_id, l.name AS lot_name, o.quantity, o.unit_price_minor, o.purchased_at, l.pickup_to,
              r.redeemed_at, l.pickup_to <= now() AS pickup_ended,
              to_char(o.purchased_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS position_at
       FROM orders o
       JOIN venues v ON v.id = o.venue_id
       JOIN lots l ON l.venue_id = o.venue_id AND l.id = o.lot_id
       LEFT JOIN redemption_log r ON r.order_id = o.order_id
       WHERE ${IN_PERIOD}
         AND ($4::timestamptz IS NULL OR (o.purchased_at, o.order_id) < ($4::timestamptz, $5::uuid))
       ORDER BY o.purchased_at DESC, o.order_id DESC
       LIMIT $6`,
      [venueId, from, to, after?.at ?? null, after?.id ?? null, limit],
    );
    return result.rows.map((row) => ({
      orderId: row.order_id,
      lotName: row.lot_name,
      quantity: row.quantity,
      unitPriceMinor: row.unit_price_minor,
      purchasedAt: row.purchased_at,
      pickupTo: row.pickup_to,
      redeemedAt: row.redeemed_at,
      pickupEnded: row.pickup_ended,
      position: { at: row.position_at, id: row.order_id },
    }));
  }
}
