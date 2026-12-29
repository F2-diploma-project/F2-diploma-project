import { Inject, Injectable } from '@nestjs/common';
import type { Pool } from 'pg';
import { JOURNAL_FROM, STATE_OF_ROW, type ExportRow, type JournalDay, type JournalTotals, type SaleRow } from '../analytics/analytics.repository';
import type { SaleState } from '../analytics/analytics.dto';
import { PG_POOL } from '../database/database.module';
import type { LotPosition } from '../lots/lots.repository';

/**
 * Orders of the network's venues ($1; optionally only venue $4) bought on each venue's own local days $2…$3.
 * The network is joined on every row, so a venue that left the network is never counted (no list read apart).
 */
const IN_NETWORK_PERIOD = `v.network_id = $1 AND ($4::uuid IS NULL OR v.id = $4::uuid)
  AND o.purchased_at >= ($2::date::timestamp AT TIME ZONE v.timezone)
  AND o.purchased_at < (($3::date + 1)::timestamp AT TIME ZONE v.timezone)`;

export interface VenueTotals {
  venueId: string;
  name: string;
  suspended: boolean;
  revenueMinor: number;
  itemsCount: number;
}

export interface NetworkSaleRow extends SaleRow {
  venueId: string;
  venueName: string;
}

export interface NetworkExportRow extends ExportRow {
  venueName: string;
}

/** Read-only SQL over all venues of one network at once (NFR-NET-3: one query, not one per venue). */
@Injectable()
export class NetworkAnalyticsRepository {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  /** Each venue's sales from its own local midnight `days - 1` days ago until now; most revenue first. */
  async salesSinceByVenue(networkId: string, days: number): Promise<VenueTotals[]> {
    const result = await this.pool.query<{ id: string; name: string; suspended: boolean; revenue: string; items: string }>(
      `SELECT v.id, v.name, v.suspended_at IS NOT NULL AS suspended,
              COALESCE(sum(o.quantity::bigint * o.unit_price_minor), 0)::text AS revenue,
              COALESCE(sum(o.quantity), 0)::text AS items
       FROM venues v
       LEFT JOIN orders o ON o.venue_id = v.id AND o.refunded_at IS NULL
         AND o.purchased_at >= (((now() AT TIME ZONE v.timezone)::date - $2::int)::timestamp AT TIME ZONE v.timezone)
         AND o.purchased_at <= now()
       WHERE v.network_id = $1
       GROUP BY v.id
       ORDER BY COALESCE(sum(o.quantity::bigint * o.unit_price_minor), 0) DESC, v.name, v.id`,
      [networkId, days - 1],
    );
    return result.rows.map((row) => ({
      venueId: row.id,
      name: row.name,
      suspended: row.suspended,
      revenueMinor: Number(row.revenue),
      itemsCount: Number(row.items),
    }));
  }

  async salesTotals(networkId: string, from: string, to: string, venueId: string | null): Promise<JournalTotals> {
    const result = await this.pool.query<{ orders: string; items: string; revenue: string; redeemed_items: string; not_picked_up: string }>(
      `SELECT count(*)::text AS orders, COALESCE(sum(o.quantity), 0)::text AS items,
              COALESCE(sum(o.quantity::bigint * o.unit_price_minor), 0)::text AS revenue,
              COALESCE(sum(o.quantity) FILTER (WHERE r.order_id IS NOT NULL), 0)::text AS redeemed_items,
              count(*) FILTER (WHERE ${STATE_OF_ROW} = 'not_picked_up')::text AS not_picked_up
       FROM ${JOURNAL_FROM}
       WHERE ${IN_NETWORK_PERIOD} AND o.refunded_at IS NULL`,
      [networkId, from, to, venueId],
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

  /** Each local day with sales, newest first; a day is the venue's own, so venues in other zones add to their day. */
  async salesDays(networkId: string, from: string, to: string, venueId: string | null): Promise<JournalDay[]> {
    const result = await this.pool.query<{ d: string; orders: string; items: string; revenue: string }>(
      `SELECT to_char(o.purchased_at AT TIME ZONE v.timezone, 'YYYY-MM-DD') AS d, count(*)::text AS orders,
              sum(o.quantity)::text AS items, sum(o.quantity::bigint * o.unit_price_minor)::text AS revenue
       FROM orders o JOIN venues v ON v.id = o.venue_id
       WHERE ${IN_NETWORK_PERIOD} AND o.refunded_at IS NULL
       GROUP BY 1
       ORDER BY 1 DESC`,
      [networkId, from, to, venueId],
    );
    return result.rows.map((row) => ({ date: row.d, ordersCount: Number(row.orders), itemsCount: Number(row.items), revenueMinor: Number(row.revenue) }));
  }

  /** One page, newest first by (purchased_at, order_id); order ids are unique across venues. */
  async salesPage(
    networkId: string,
    from: string,
    to: string,
    venueId: string | null,
    state: SaleState | null,
    after: LotPosition | null,
    limit: number,
  ): Promise<NetworkSaleRow[]> {
    const result = await this.pool.query<{
      order_id: string;
      venue_id: string;
      venue_name: string;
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
      `SELECT o.order_id, v.id AS venue_id, v.name AS venue_name, l.name AS lot_name, o.quantity, o.unit_price_minor,
              o.purchased_at, l.pickup_to,
              to_char(o.purchased_at AT TIME ZONE v.timezone, 'YYYY-MM-DD') AS purchased_date, m.photo_url,
              r.redeemed_at, l.pickup_to <= now() AS pickup_ended, o.status = 'refunded' AS refunded,
              to_char(o.purchased_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS position_at
       FROM ${JOURNAL_FROM}
       WHERE ${IN_NETWORK_PERIOD}
         AND ($8::text IS NULL OR ${STATE_OF_ROW} = $8::text)
         AND ($5::timestamptz IS NULL OR (o.purchased_at, o.order_id) < ($5::timestamptz, $6::uuid))
       ORDER BY o.purchased_at DESC, o.order_id DESC
       LIMIT $7`,
      [networkId, from, to, venueId, after?.at ?? null, after?.id ?? null, limit, state],
    );
    return result.rows.map((row) => ({
      orderId: row.order_id,
      venueId: row.venue_id,
      venueName: row.venue_name,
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

  /** The accountant export of every venue of the network (same rules as a venue's export), oldest first. */
  async exportRows(networkId: string, from: string, to: string): Promise<NetworkExportRow[]> {
    const result = await this.pool.query<{
      kind: 'sale' | 'refunded' | 'write_off';
      venue: string;
      d: string;
      tm: string;
      name: string;
      qty: number;
      price: number;
      redeemed: boolean;
      is_surprise: boolean;
    }>(
      `SELECT kind, venue, to_char(at AT TIME ZONE tz, 'YYYY-MM-DD') AS d, to_char(at AT TIME ZONE tz, 'HH24:MI') AS tm,
              name, qty, price, redeemed, is_surprise
       FROM (
         SELECT o.purchased_at AS at, CASE WHEN o.refunded_at IS NULL THEN 'sale' ELSE 'refunded' END AS kind, v.name AS venue, l.name, o.quantity AS qty, o.unit_price_minor AS price,
                r.order_id IS NOT NULL AS redeemed, v.timezone AS tz, l.is_surprise
         FROM orders o
         JOIN venues v ON v.id = o.venue_id
         JOIN lots l ON l.venue_id = o.venue_id AND l.id = o.lot_id
         LEFT JOIN redemption_log r ON r.order_id = o.order_id
         WHERE ${IN_NETWORK_PERIOD}
         UNION ALL
         SELECT l.pickup_to, 'write_off', v.name, l.name, l.quantity, l.base_price_minor, false, v.timezone, l.is_surprise
         FROM lots l
         JOIN venues v ON v.id = l.venue_id
         WHERE v.network_id = $1 AND l.status <> 'draft' AND l.quantity > 0
           AND (l.pickup_to <= now() OR l.status = 'withdrawn')
           AND l.pickup_to > ($2::date::timestamp AT TIME ZONE v.timezone)
           AND l.pickup_to <= (($3::date + 1)::timestamp AT TIME ZONE v.timezone)
       ) rows
       ORDER BY at, venue, kind, name`,
      [networkId, from, to, null],
    );
    return result.rows.map((row) => ({
      kind: row.kind,
      venueName: row.venue,
      date: row.d,
      time: row.tm,
      name: row.name,
      quantity: row.qty,
      priceMinor: row.price,
      redeemed: row.redeemed,
      isSurprise: row.is_surprise,
    }));
  }
}
