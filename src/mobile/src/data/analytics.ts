import type { OrderReceipt } from './orders';
import type { PhotoSource as ImageSource } from './types';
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

/** Стан продажу в журналі: видано, чекає видачі, не забрали після вікна. */
export type SaleState = 'awaiting' | 'not_picked_up' | 'redeemed' | 'refunded';

/** Фото з API — адреса; у заглушці ще й вбудоване фото (як `MenuItem.photo`). */
/** Фото позиції: адреса, локальне фото або (для сюрпризу) службова адреса з токеном; `null` — фото немає. */
export type PhotoSource = ImageSource | null;

export interface SaleRecord {
  order_id: string;
  lot_name: string;
  photo_url: PhotoSource;
  quantity: number;
  unit_price_minor: number;
  total_minor: number;
  purchased_at: string;
  purchased_date: string;
  pickup_to: string;
  state: SaleState;
  redeemed_at: string | null;
  /** Фіскальний чек продажу; `null` — чека немає. */
  fiscal_receipt: OrderReceipt | null;
  /** Лише зведений журнал мережі (PRD 7): точка продажу. */
  venue_id?: string;
  venue_name?: string;
}

export interface JournalDay {
  date: string;
  orders_count: number;
  items_count: number;
  revenue_minor: number;
}

/** `GET /v1/venue/analytics/sales`: `totals` і `days` — за весь період, хоч би який фільтр. */
export interface SalesJournal {
  from: string;
  to: string;
  currency: 'UAH';
  totals: { orders_count: number; items_count: number; revenue_minor: number; redeemed_items_count: number; not_picked_up_count: number };
  days: JournalDay[];
  items: SaleRecord[];
  next_cursor: string | null;
}

export interface SalesQuery {
  from: string;
  to: string;
  /** Лише зведений журнал мережі: одна точка. */
  venue_id?: string;
  state?: SaleState;
  cursor?: string;
  limit?: number;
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
  photo_url: PhotoSource;
  pickup_from: string;
  pickup_to: string;
  pickup_ended: boolean;
  withdrawn: boolean;
  /** Лот-сюрприз: на позиції мітка «Сюрприз» (PRD 4.15.2). */
  is_surprise: boolean;
}

/** `GET /v1/venue/analytics/shift-report`: лоти, вікно видачі яких закінчується цього дня закладу. */
export interface ShiftReport {
  date: string;
  currency: 'UAH';
  generated_at: string;
  totals: ShiftCounts;
  items: ShiftReportItem[];
}

export interface AnalyticsService {
  summary(period: AnalyticsPeriod): Promise<AnalyticsSummary>;
  salesTrend(from: string, to: string): Promise<SalesTrend>;
  sales(query: SalesQuery): Promise<SalesJournal>;
  /** Без дати — сьогоднішня зміна закладу. */
  shiftReport(date?: string): Promise<ShiftReport>;
  /** Файл для бухгалтера (CSV) — той самий текст, що піде через «Поділитися». */
  exportCsv(from: string, to: string): Promise<string>;
}

/** Найдовший період журналу й експорту, який приймає API. */
export const JOURNAL_MAX_DAYS = 31;

/**
 * Розбирає CSV експорту (`;`, лапки, BOM, CRLF) у рядки клітинок — для таблиці на екрані «Експорт».
 * Апостроф, яким сервер захищає клітинки від формул, лишається, як у файлі.
 */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  const src = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"' && src[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ';') {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += ch;
  }
  if (cell !== '' || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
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
