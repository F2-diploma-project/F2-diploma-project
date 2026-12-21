import { Injectable } from '@nestjs/common';
import { AnalyticsCache } from './analytics-cache';
import { checkPeriod } from './analytics-dates';
import { decodeVenueCursor, encodeVenueCursor } from '../lots/lot-cursor';
import {
  AnalyticsSummary,
  JOURNAL_MAX_DAYS,
  JOURNAL_PAGE_DEFAULT,
  PERIOD_DAYS,
  SaleState,
  SalesJournal,
  SalesTrend,
  SummaryPeriod,
  TREND_MAX_DAYS,
} from './analytics.dto';
import { AnalyticsRepository, SaleRow } from './analytics.repository';

function saleState(row: SaleRow): SaleState {
  if (row.redeemedAt !== null) return 'redeemed';
  return row.pickupEnded ? 'not_picked_up' : 'awaiting';
}

@Injectable()
export class AnalyticsService {
  constructor(
    private readonly repository: AnalyticsRepository,
    private readonly cache: AnalyticsCache,
  ) {}

  /**
   * Recovered revenue and saved items (SRS-FUN-29): every order Theme 1 confirmed, redeemed or not.
   * Cached for 300 s (SRS-FUN-31); the key has no date, so for up to 300 s after midnight "day" may still be yesterday's.
   */
  async summary(venueId: string, period: SummaryPeriod): Promise<AnalyticsSummary> {
    const key = `analytics:${venueId}:summary:${period}`;
    const hit = await this.cache.read<AnalyticsSummary>(key);
    if (hit) return { ...hit, cached: true };
    const totals = await this.repository.salesSince(venueId, PERIOD_DAYS[period]);
    const summary: AnalyticsSummary = {
      period,
      from: totals.from.toISOString(),
      to: totals.to.toISOString(),
      recovered_revenue_minor: totals.revenueMinor,
      saved_items_count: totals.itemsCount,
      currency: 'UAH',
      generated_at: new Date().toISOString(),
      cached: false,
    };
    await this.cache.write(key, summary);
    return summary;
  }

  /** Sales by venue-local day (SRS-FUN-30), cached for 300 s. */
  async salesTrend(venueId: string, from: string, to: string): Promise<SalesTrend> {
    checkPeriod(from, to, TREND_MAX_DAYS);
    const key = `analytics:${venueId}:trend:${from}:${to}`;
    const hit = await this.cache.read<SalesTrend>(key);
    if (hit) return hit;
    const days = await this.repository.salesByDay(venueId, from, to);
    const trend: SalesTrend = {
      from,
      to,
      currency: 'UAH',
      points: days.map((day) => ({ date: day.date, revenue_minor: day.revenueMinor, items_count: day.itemsCount })),
    };
    await this.cache.write(key, trend);
    return trend;
  }

  /** The sales journal (Maria, 2026-12-15): every sale of the period, live data, totals of the whole period. */
  async sales(venueId: string, from: string, to: string, cursor: string | undefined, limit = JOURNAL_PAGE_DEFAULT): Promise<SalesJournal> {
    checkPeriod(from, to, JOURNAL_MAX_DAYS);
    const after = cursor === undefined ? null : decodeVenueCursor(cursor);
    const [totals, rows] = await Promise.all([
      this.repository.salesTotals(venueId, from, to),
      this.repository.salesPage(venueId, from, to, after, limit + 1),
    ]);
    const page = rows.slice(0, limit);
    const last = page.at(-1);
    return {
      from,
      to,
      currency: 'UAH',
      totals: { orders_count: totals.ordersCount, items_count: totals.itemsCount, revenue_minor: totals.revenueMinor },
      items: page.map((row) => ({
        order_id: row.orderId,
        lot_name: row.lotName,
        quantity: row.quantity,
        unit_price_minor: row.unitPriceMinor,
        total_minor: row.quantity * row.unitPriceMinor,
        purchased_at: row.purchasedAt.toISOString(),
        pickup_to: row.pickupTo.toISOString(),
        state: saleState(row),
        redeemed_at: row.redeemedAt?.toISOString() ?? null,
      })),
      next_cursor: rows.length > limit && last ? encodeVenueCursor(last.position) : null,
    };
  }
}
