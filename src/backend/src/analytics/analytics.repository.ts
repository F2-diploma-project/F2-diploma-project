import { Inject, Injectable } from '@nestjs/common';
import type { Pool } from 'pg';
import { ApiError } from '../common/api-error';
import { PG_POOL } from '../database/database.module';
import type { LotPosition } from '../lots/lots.repository';
import type { SaleState } from './analytics.dto';

export interface DaySales {
  date: string;
  revenueMinor: number;
  itemsCount: number;
}

export interface JournalTotals {
  ordersCount: number;
  itemsCount: number;
  revenueMinor: number;
  redeemedItemsCount: number;
  notPickedUpCount: number;
}

export interface JournalDay {
  date: string;
  ordersCount: number;
  itemsCount: number;
  revenueMinor: number;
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
  purchasedDate: string;
  photoUrl: string | null;
  pickupTo: Date;
  redeemedAt: Date | null;
  pickupEnded: boolean;
  refunded: boolean;
  position: LotPosition;
}

export interface ShiftLotRow {
  lotId: string;
  lotName: string;
  photoUrl: string | null;
  priceMinor: number;
  pickupFrom: Date;
  pickupTo: Date;
  pickupEnded: boolean;
  withdrawn: boolean;
  remaining: number;
  sold: number;
  soldMinor: number;
  redeemed: number;
  waiting: number;
  isSurprise: boolean;
  photoKey: string | null;
}

export interface ExportRow {
  kind: 'sale' | 'refunded' | 'write_off';
  date: string;
  time: string;
  name: string;
  quantity: number;
  priceMinor: number;
  redeemed: boolean;
  isSurprise: boolean;
}

/** Orders bought on venue-local days $2…$3 (both included) of venue $1. */
const IN_PERIOD = `o.venue_id = $1
  AND o.purchased_at >= ($2::date::timestamp AT TIME ZONE v.timezone)
  AND o.purchased_at < (($3::date + 1)::timestamp AT TIME ZONE v.timezone)`;

/** Journal rows: the order, its lot, the lot's menu photo and the give-out record. */
export const JOURNAL_FROM = `orders o
       JOIN venues v ON v.id = o.venue_id
       JOIN lots l ON l.venue_id = o.venue_id AND l.id = o.lot_id
       LEFT JOIN menu_items m ON m.venue_id = l.venue_id AND m.id = l.menu_item_id
       LEFT JOIN redemption_log r ON r.order_id = o.order_id`;

/** Pickup state of a journal row, as the service names it (redeemed / not picked up / awaiting). */
export const STATE_OF_ROW = `CASE WHEN o.status = 'refunded' THEN 'refunded' WHEN r.order_id IS NOT NULL THEN 'redeemed' WHEN l.pickup_to <= now() THEN 'not_picked_up' ELSE 'awaiting' END`;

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
       LEFT JOIN orders o ON o.venue_id = $1 AND o.purchased_at >= b.from_at AND o.purchased_at <= b.to_at AND o.refunded_at IS NULL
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
       LEFT JOIN orders o ON o.venue_id = v.id AND o.refunded_at IS NULL
         AND o.purchased_at >= (d.day::date::timestamp AT TIME ZONE v.timezone)
         AND o.purchased_at < ((d.day::date + 1)::timestamp AT TIME ZONE v.timezone)
       WHERE v.id = $1
       GROUP BY d.day
       ORDER BY d.day`,
      [venueId, from, to],
    );
    return result.rows.map((row) => ({ date: row.date, revenueMinor: Number(row.revenue), itemsCount: Number(row.items) }));
  }

  /** Totals of the whole period, whatever the list filter. */
  async salesTotals(venueId: string, from: string, to: string): Promise<JournalTotals> {
    const result = await this.pool.query<{ orders: string; items: string; revenue: string; redeemed_items: string; not_picked_up: string }>(
      `SELECT count(*)::text AS orders, COALESCE(sum(o.quantity), 0)::text AS items,
              COALESCE(sum(o.quantity::bigint * o.unit_price_minor), 0)::text AS revenue,
              COALESCE(sum(o.quantity) FILTER (WHERE r.order_id IS NOT NULL), 0)::text AS redeemed_items,
              count(*) FILTER (WHERE ${STATE_OF_ROW} = 'not_picked_up')::text AS not_picked_up
       FROM ${JOURNAL_FROM}
       WHERE ${IN_PERIOD} AND o.refunded_at IS NULL`,
      [venueId, from, to],
    );
    const row = result.rows[0];
    return {
      ordersCount: Number(row?.orders ?? 0),
      itemsCount: Number(row?.items ?? 0),
      revenueMinor: Number(row?.revenue ?? 0),
      redeemedItemsCount: Number(row?.redeemed_items ?? 0),
      notPickedUpCount: Number(row?.not_picked_up ?? 0),
    };
  }

  /** Each venue-local day of the period with sales, newest first, whatever the list filter. */
  async salesDays(venueId: string, from: string, to: string): Promise<JournalDay[]> {
    const result = await this.pool.query<{ d: string; orders: string; items: string; revenue: string }>(
      `SELECT to_char(o.purchased_at AT TIME ZONE v.timezone, 'YYYY-MM-DD') AS d, count(*)::text AS orders,
              sum(o.quantity)::text AS items, sum(o.quantity::bigint * o.unit_price_minor)::text AS revenue
       FROM orders o JOIN venues v ON v.id = o.venue_id
       WHERE ${IN_PERIOD} AND o.refunded_at IS NULL
       GROUP BY 1
       ORDER BY 1 DESC`,
      [venueId, from, to],
    );
    return result.rows.map((row) => ({ date: row.d, ordersCount: Number(row.orders), itemsCount: Number(row.items), revenueMinor: Number(row.revenue) }));
  }

  /** One page of the journal, newest first, ordered by (purchased_at, order_id) descending; `after` continues a page. */
  async salesPage(venueId: string, from: string, to: string, state: SaleState | null, after: LotPosition | null, limit: number): Promise<SaleRow[]> {
    const result = await this.pool.query<{
      order_id: string;
      lot_name: string;
      quantity: number;
      unit_price_minor: number;
      purchased_at: Date;
      purchased_date: string;
      photo_url: string | null;
      pickup_to: Date;
      redeemed_at: Date | null;
      pickup_ended: boolean;
      refunded: boolean;
      position_at: string;
    }>(
      `SELECT o.order_id, l.name AS lot_name, o.quantity, o.unit_price_minor, o.purchased_at, l.pickup_to,
              to_char(o.purchased_at AT TIME ZONE v.timezone, 'YYYY-MM-DD') AS purchased_date, m.photo_url,
              r.redeemed_at, l.pickup_to <= now() AS pickup_ended, o.status = 'refunded' AS refunded,
              to_char(o.purchased_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS position_at
       FROM ${JOURNAL_FROM}
       WHERE ${IN_PERIOD}
         AND ($7::text IS NULL OR ${STATE_OF_ROW} = $7::text)
         AND ($4::timestamptz IS NULL OR (o.purchased_at, o.order_id) < ($4::timestamptz, $5::uuid))
       ORDER BY o.purchased_at DESC, o.order_id DESC
       LIMIT $6`,
      [venueId, from, to, after?.at ?? null, after?.id ?? null, limit, state],
    );
    return result.rows.map((row) => ({
      orderId: row.order_id,
      lotName: row.lot_name,
      quantity: row.quantity,
      unitPriceMinor: row.unit_price_minor,
      purchasedAt: row.purchased_at,
      purchasedDate: row.purchased_date,
      photoUrl: row.photo_url,
      pickupTo: row.pickup_to,
      redeemedAt: row.redeemed_at,
      pickupEnded: row.pickup_ended,
      refunded: row.refunded,
      position: { at: row.position_at, id: row.order_id },
    }));
  }

  /** Today's date in the venue's time zone. */
  async venueToday(venueId: string): Promise<string> {
    const result = await this.pool.query<{ today: string }>(
      `SELECT to_char((now() AT TIME ZONE timezone)::date, 'YYYY-MM-DD') AS today FROM venues WHERE id = $1`,
      [venueId],
    );
    const row = result.rows[0];
    if (!row) throw ApiError.unauthorized();
    return row.today;
  }

  /** Published lots whose pickup window ends on venue-local day $2, with their orders summed up. */
  async shiftLots(venueId: string, date: string): Promise<ShiftLotRow[]> {
    const result = await this.pool.query<{
      lot_id: string;
      lot_name: string;
      photo_url: string | null;
      price_minor: number;
      pickup_from: Date;
      pickup_to: Date;
      pickup_ended: boolean;
      withdrawn: boolean;
      remaining: number;
      sold: string;
      sold_minor: string;
      redeemed: string;
      waiting: string;
      is_surprise: boolean;
      photo_key: string | null;
    }>(
      `SELECT l.id AS lot_id, l.name AS lot_name, m.photo_url, l.base_price_minor AS price_minor, l.pickup_from, l.pickup_to,
              l.pickup_to <= now() AS pickup_ended, l.status = 'withdrawn' AS withdrawn, l.quantity AS remaining,
              COALESCE(sum(o.quantity), 0)::text AS sold,
              COALESCE(sum(o.quantity::bigint * o.unit_price_minor), 0)::text AS sold_minor,
              COALESCE(sum(o.quantity) FILTER (WHERE r.order_id IS NOT NULL), 0)::text AS redeemed,
              COALESCE(sum(o.quantity) FILTER (WHERE o.order_id IS NOT NULL AND r.order_id IS NULL), 0)::text AS waiting,
              l.is_surprise, l.photo_key
       FROM lots l
       JOIN venues v ON v.id = l.venue_id
       LEFT JOIN menu_items m ON m.venue_id = l.venue_id AND m.id = l.menu_item_id
       LEFT JOIN orders o ON o.venue_id = l.venue_id AND o.lot_id = l.id AND o.refunded_at IS NULL
       LEFT JOIN redemption_log r ON r.order_id = o.order_id
       WHERE l.venue_id = $1 AND l.status <> 'draft'
         AND l.pickup_to > ($2::date::timestamp AT TIME ZONE v.timezone)
         AND l.pickup_to <= (($2::date + 1)::timestamp AT TIME ZONE v.timezone)
       GROUP BY l.id, m.photo_url
       ORDER BY l.pickup_to, l.name, l.id`,
      [venueId, date],
    );
    return result.rows.map((row) => ({
      lotId: row.lot_id,
      lotName: row.lot_name,
      photoUrl: row.photo_url,
      priceMinor: row.price_minor,
      pickupFrom: row.pickup_from,
      pickupTo: row.pickup_to,
      pickupEnded: row.pickup_ended,
      withdrawn: row.withdrawn,
      remaining: row.remaining,
      sold: Number(row.sold),
      soldMinor: Number(row.sold_minor),
      redeemed: Number(row.redeemed),
      waiting: Number(row.waiting),
      isSurprise: row.is_surprise,
      photoKey: row.photo_key,
    }));
  }

  /**
   * Rows of the accountant export, oldest first: every sale by its purchase time, and every write-off
   * (what is left of a lot whose window ended or which was withdrawn) by the end of its pickup window.
   */
  async exportRows(venueId: string, from: string, to: string): Promise<ExportRow[]> {
    const result = await this.pool.query<{ kind: 'sale' | 'refunded' | 'write_off'; d: string; tm: string; name: string; qty: number; price: number; redeemed: boolean; is_surprise: boolean }>(
      `SELECT kind, to_char(at AT TIME ZONE tz, 'YYYY-MM-DD') AS d, to_char(at AT TIME ZONE tz, 'HH24:MI') AS tm, name, qty, price, redeemed,
              is_surprise
       FROM (
         SELECT o.purchased_at AS at, CASE WHEN o.refunded_at IS NULL THEN 'sale' ELSE 'refunded' END AS kind, l.name, o.quantity AS qty, o.unit_price_minor AS price,
                r.order_id IS NOT NULL AS redeemed, v.timezone AS tz, l.is_surprise
         FROM orders o
         JOIN venues v ON v.id = o.venue_id
         JOIN lots l ON l.venue_id = o.venue_id AND l.id = o.lot_id
         LEFT JOIN redemption_log r ON r.order_id = o.order_id
         WHERE ${IN_PERIOD}
         UNION ALL
         SELECT l.pickup_to, 'write_off', l.name, l.quantity, l.base_price_minor, false, v.timezone, l.is_surprise
         FROM lots l
         JOIN venues v ON v.id = l.venue_id
         WHERE l.venue_id = $1 AND l.status <> 'draft' AND l.quantity > 0
           AND (l.pickup_to <= now() OR l.status = 'withdrawn')
           AND l.pickup_to > ($2::date::timestamp AT TIME ZONE v.timezone)
           AND l.pickup_to <= (($3::date + 1)::timestamp AT TIME ZONE v.timezone)
       ) rows
       ORDER BY at, kind, name`,
      [venueId, from, to],
    );
    return result.rows.map((row) => ({ kind: row.kind, date: row.d, time: row.tm, name: row.name, quantity: row.qty, priceMinor: row.price, redeemed: row.redeemed, isSurprise: row.is_surprise }));
  }
}
