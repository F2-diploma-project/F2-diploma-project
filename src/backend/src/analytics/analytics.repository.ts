import { Inject, Injectable } from '@nestjs/common';
import type { Pool } from 'pg';
import { ApiError } from '../common/api-error';
import { PG_POOL } from '../database/database.module';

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
}
