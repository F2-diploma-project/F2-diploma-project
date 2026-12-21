import { Inject, Injectable } from '@nestjs/common';
import type { Pool } from 'pg';
import { ApiError } from '../common/api-error';
import { PG_POOL } from '../database/database.module';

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
}
