import { IsIn } from 'class-validator';

export const SUMMARY_PERIODS = ['day', 'week', 'month'] as const;
export type SummaryPeriod = (typeof SUMMARY_PERIODS)[number];

/** Days counted back from today (today included) for each summary period. */
export const PERIOD_DAYS: Record<SummaryPeriod, number> = { day: 1, week: 7, month: 30 };

export class SummaryQuery {
  @IsIn(SUMMARY_PERIODS)
  period!: SummaryPeriod;
}

export interface AnalyticsSummary {
  period: SummaryPeriod;
  from: string;
  to: string;
  recovered_revenue_minor: number;
  saved_items_count: number;
  currency: 'UAH';
  generated_at: string;
  cached: boolean;
}
