import { Injectable } from '@nestjs/common';
import { AnalyticsSummary, PERIOD_DAYS, SummaryPeriod } from './analytics.dto';
import { AnalyticsRepository } from './analytics.repository';

@Injectable()
export class AnalyticsService {
  constructor(private readonly repository: AnalyticsRepository) {}

  /** Recovered revenue and saved items (SRS-FUN-29): every order Theme 1 confirmed, redeemed or not. */
  async summary(venueId: string, period: SummaryPeriod): Promise<AnalyticsSummary> {
    const totals = await this.repository.salesSince(venueId, PERIOD_DAYS[period]);
    return {
      period,
      from: totals.from.toISOString(),
      to: totals.to.toISOString(),
      recovered_revenue_minor: totals.revenueMinor,
      saved_items_count: totals.itemsCount,
      currency: 'UAH',
      generated_at: new Date().toISOString(),
      cached: false,
    };
  }
}
