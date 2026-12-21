import { Injectable } from '@nestjs/common';
import { AnalyticsCache } from './analytics-cache';
import { checkPeriod } from './analytics-dates';
import { AnalyticsSummary, PERIOD_DAYS, SalesTrend, SummaryPeriod, TREND_MAX_DAYS } from './analytics.dto';
import { AnalyticsRepository } from './analytics.repository';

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
}
