import { IsIn, Matches } from 'class-validator';
import { DATE_PATTERN } from './analytics-dates';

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

/** Longest sales trend the API returns (SRS-FUN-30). */
export const TREND_MAX_DAYS = 90;

export class PeriodQuery {
  @Matches(DATE_PATTERN, { message: 'from must be a date YYYY-MM-DD' })
  from!: string;

  @Matches(DATE_PATTERN, { message: 'to must be a date YYYY-MM-DD' })
  to!: string;
}

export interface TrendPoint {
  date: string;
  revenue_minor: number;
  items_count: number;
}

export interface SalesTrend {
  from: string;
  to: string;
  currency: 'UAH';
  points: TrendPoint[];
}
