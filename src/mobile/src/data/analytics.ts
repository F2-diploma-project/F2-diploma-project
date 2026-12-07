/** Аналітика — `GET /v1/venue/analytics/summary` і `/v1/venue/analytics/sales-trend` (`docs/api/openapi.yaml`). */

export type AnalyticsPeriod = 'day' | 'week' | 'month';

export interface AnalyticsSummary {
  period: AnalyticsPeriod;
  from: string;
  to: string;
  recovered_revenue_minor: number;
  saved_items_count: number;
  currency: 'UAH';
  generated_at: string;
  cached: boolean;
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

export interface AnalyticsService {
  summary(period: AnalyticsPeriod): Promise<AnalyticsSummary>;
  salesTrend(from: string, to: string): Promise<SalesTrend>;
}

/** Найдовший період динаміки, який приймає API. */
export const TREND_MAX_DAYS = 90;

export const PERIOD_DAYS: Record<Exclude<AnalyticsPeriod, 'day'>, number> = { week: 7, month: 30 };

/** Дата у форматі API (`YYYY-MM-DD`) за місцевим часом. */
export function isoDate(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function addDays(date: string, days: number): string {
  const [y, m, d] = date.split('-').map(Number);
  return isoDate(new Date(y, m - 1, d + days));
}

/** Діапазон динаміки: поточний період і попередній такої ж довжини — для порівняння «до минулого тижня». */
export function trendRange(period: 'week' | 'month', now: Date): { from: string; to: string } {
  const to = isoDate(now);
  return { from: addDays(to, -2 * PERIOD_DAYS[period] + 1), to };
}

/** Порівняння останніх `days` днів із попередніми: відсоток доходу (null — нема з чим порівняти) і різниця в штуках. */
export function compareTrend(points: TrendPoint[], days: number): { revenuePercent: number | null; itemsDelta: number } {
  const current = points.slice(-days);
  const previous = points.slice(-2 * days, -days);
  const sum = (ps: TrendPoint[], key: 'revenue_minor' | 'items_count') => ps.reduce((s, p) => s + p[key], 0);
  const prevRevenue = sum(previous, 'revenue_minor');
  return {
    revenuePercent: prevRevenue > 0 ? Math.round(((sum(current, 'revenue_minor') - prevRevenue) / prevRevenue) * 100) : null,
    itemsDelta: sum(current, 'items_count') - sum(previous, 'items_count'),
  };
}

export function bestDay(points: TrendPoint[]): TrendPoint | null {
  return points.reduce<TrendPoint | null>((best, p) => (p.revenue_minor > 0 && (!best || p.revenue_minor > best.revenue_minor) ? p : best), null);
}

const WEEKDAYS = ['неділя', 'понеділок', 'вівторок', 'середа', 'четвер', 'п’ятниця', 'субота'];
const WEEKDAYS_SHORT = ['Нд', 'Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб'];

const dayOf = (date: string) => {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(y, m - 1, d).getDay();
};

export const weekdayName = (date: string) => WEEKDAYS[dayOf(date)];
export const weekdayShort = (date: string) => WEEKDAYS_SHORT[dayOf(date)];

/** 2600 ₴ (260000 коп.) → «2,6» — підпис стовпчика в тисячах гривень. */
export function thousands(minor: number): string {
  return (Math.round(minor / 10_000) / 10).toString().replace('.', ',');
}
