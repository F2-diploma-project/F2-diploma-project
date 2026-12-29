import type { OrderReceiptView } from '../common/sale-receipts.port';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, Matches, Max, MaxLength, Min } from 'class-validator';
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

/** Longest period of the sales journal and the export. */
export const JOURNAL_MAX_DAYS = 31;
export const JOURNAL_PAGE_DEFAULT = 50;
export const JOURNAL_PAGE_MAX = 100;

export const SALE_STATES = ['awaiting', 'not_picked_up', 'redeemed', 'refunded'] as const;
export type SaleState = (typeof SALE_STATES)[number];

export class SalesQuery extends PeriodQuery {
  /** Only the sales in this pickup state; totals and day sums still cover the whole period. */
  @IsOptional()
  @IsIn(SALE_STATES)
  state?: SaleState;

  @IsOptional()
  @IsString()
  @MaxLength(512)
  cursor?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(JOURNAL_PAGE_MAX)
  limit?: number;
}

export interface SaleRecord {
  order_id: string;
  lot_name: string;
  quantity: number;
  unit_price_minor: number;
  total_minor: number;
  purchased_at: string;
  /** Venue-local day of the purchase, for the journal's day headings. */
  purchased_date: string;
  photo_url: string | null;
  pickup_to: string;
  state: SaleState;
  redeemed_at: string | null;
  /** The fiscal receipt of the sale (PRD 6); null without one or without the fiscal module. */
  fiscal_receipt: OrderReceiptView | null;
}

export interface SalesJournal {
  from: string;
  to: string;
  currency: 'UAH';
  totals: { orders_count: number; items_count: number; revenue_minor: number; redeemed_items_count: number; not_picked_up_count: number };
  /** Sales of each venue-local day of the period that had any, newest first. */
  days: { date: string; orders_count: number; items_count: number; revenue_minor: number }[];
  items: SaleRecord[];
  next_cursor: string | null;
}

/** How far back a shift report goes: as far as the sales trend. */
export const SHIFT_MAX_DAYS_BACK = 90;

export class ShiftReportQuery {
  @IsOptional()
  @Matches(DATE_PATTERN, { message: 'date must be a date YYYY-MM-DD' })
  date?: string;
}

export interface ShiftCounts {
  offered: number;
  sold: number;
  redeemed: number;
  not_picked_up: number;
  unsold: number;
  on_sale: number;
  sold_minor: number;
  unsold_minor: number;
}

export interface ShiftReportItem extends ShiftCounts {
  lot_id: string;
  lot_name: string;
  photo_url: string | null;
  pickup_from: string;
  pickup_to: string;
  pickup_ended: boolean;
  withdrawn: boolean;
  /** Лот-сюрприз (PRD 4.15.2): у звіті — мітка «Сюрприз» на позиції, окремого підсумку сюрпризів немає. */
  is_surprise: boolean;
}

export interface ShiftReport {
  date: string;
  currency: 'UAH';
  generated_at: string;
  totals: ShiftCounts;
  items: ShiftReportItem[];
}
