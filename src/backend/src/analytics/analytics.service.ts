import { SALE_RECEIPTS_READER, type SaleReceiptsReader } from '../common/sale-receipts.port';
import { staffLotPhotoUrl } from '../lots/lot-photo-url';
import { Inject, Injectable, Optional } from '@nestjs/common';
import { AnalyticsCache } from './analytics-cache';
import { checkPeriod, checkShiftDay } from './analytics-dates';
import { formatMoney, toCsv } from './csv';
import { decodeVenueCursor, encodeVenueCursor } from '../lots/lot-cursor';
import {
  AnalyticsSummary,
  JOURNAL_MAX_DAYS,
  JOURNAL_PAGE_DEFAULT,
  PERIOD_DAYS,
  SaleState,
  SHIFT_MAX_DAYS_BACK,
  ShiftCounts,
  ShiftReport,
  ShiftReportItem,
  SalesJournal,
  SalesTrend,
  SummaryPeriod,
  TREND_MAX_DAYS,
} from './analytics.dto';
import { AnalyticsRepository, SaleRow, ShiftLotRow } from './analytics.repository';

function saleState(row: SaleRow): SaleState {
  if (row.refunded) return 'refunded';
  if (row.redeemedAt !== null) return 'redeemed';
  return row.pickupEnded ? 'not_picked_up' : 'awaiting';
}

const COUNT_KEYS = ['offered', 'sold', 'redeemed', 'not_picked_up', 'unsold', 'on_sale', 'sold_minor', 'unsold_minor'] as const;

/**
 * One lot of the shift report, by the rules Maria approved on 2026-12-21: offered = what is left + sold;
 * not picked up = paid, not given out after the window; unsold (write-off) = what is left after the window
 * or of a withdrawn lot; before that it is still on sale.
 */
function shiftItem(row: ShiftLotRow): ShiftReportItem {
  const closed = row.pickupEnded || row.withdrawn;
  const unsold = closed ? row.remaining : 0;
  return {
    lot_id: row.lotId,
    lot_name: row.lotName,
    // A surprise has no menu item: its own pack photo, by the staff address (R10).
    photo_url: row.isSurprise ? staffLotPhotoUrl(row.lotId, row.photoKey) : row.photoUrl,
    pickup_from: row.pickupFrom.toISOString(),
    pickup_to: row.pickupTo.toISOString(),
    pickup_ended: row.pickupEnded,
    withdrawn: row.withdrawn,
    is_surprise: row.isSurprise,
    offered: row.remaining + row.sold,
    sold: row.sold,
    redeemed: row.redeemed,
    not_picked_up: row.pickupEnded ? row.waiting : 0,
    unsold,
    on_sale: closed ? 0 : row.remaining,
    sold_minor: row.soldMinor,
    unsold_minor: unsold * row.priceMinor,
  };
}

function sumCounts(items: ShiftCounts[]): ShiftCounts {
  const totals: ShiftCounts = { offered: 0, sold: 0, redeemed: 0, not_picked_up: 0, unsold: 0, on_sale: 0, sold_minor: 0, unsold_minor: 0 };
  for (const item of items) for (const key of COUNT_KEYS) totals[key] += item[key];
  return totals;
}

@Injectable()
export class AnalyticsService {
  constructor(
    private readonly repository: AnalyticsRepository,
    private readonly cache: AnalyticsCache,
    @Optional() @Inject(SALE_RECEIPTS_READER) private readonly receipts?: SaleReceiptsReader,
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
  async sales(venueId: string, query: { from: string; to: string; state?: SaleState; cursor?: string; limit?: number }): Promise<SalesJournal> {
    const { from, to, cursor, limit = JOURNAL_PAGE_DEFAULT } = query;
    checkPeriod(from, to, JOURNAL_MAX_DAYS);
    const after = cursor === undefined ? null : decodeVenueCursor(cursor);
    const [totals, days, rows] = await Promise.all([
      this.repository.salesTotals(venueId, from, to),
      this.repository.salesDays(venueId, from, to),
      this.repository.salesPage(venueId, from, to, query.state ?? null, after, limit + 1),
    ]);
    const page = rows.slice(0, limit);
    const last = page.at(-1);
    const receipts = this.receipts ? await this.receipts.findForOrders(venueId, page.map((row) => row.orderId)) : null;
    return {
      from,
      to,
      currency: 'UAH',
      totals: {
        orders_count: totals.ordersCount,
        items_count: totals.itemsCount,
        revenue_minor: totals.revenueMinor,
        redeemed_items_count: totals.redeemedItemsCount,
        not_picked_up_count: totals.notPickedUpCount,
      },
      days: days.map((day) => ({ date: day.date, orders_count: day.ordersCount, items_count: day.itemsCount, revenue_minor: day.revenueMinor })),
      items: page.map((row) => ({
        order_id: row.orderId,
        lot_name: row.lotName,
        quantity: row.quantity,
        unit_price_minor: row.unitPriceMinor,
        total_minor: row.quantity * row.unitPriceMinor,
        purchased_at: row.purchasedAt.toISOString(),
        purchased_date: row.purchasedDate,
        photo_url: row.photoUrl,
        pickup_to: row.pickupTo.toISOString(),
        state: saleState(row),
        redeemed_at: row.redeemedAt?.toISOString() ?? null,
        fiscal_receipt: receipts?.get(row.orderId) ?? null,
      })),
      next_cursor: rows.length > limit && last ? encodeVenueCursor(last.position) : null,
    };
  }

  /** The shift report of one venue-local day (Maria, 2026-12-15 and 2026-12-20): live data, no cache. */
  async shiftReport(venueId: string, date: string | undefined): Promise<ShiftReport> {
    const today = await this.repository.venueToday(venueId);
    const day = date ?? today;
    checkShiftDay(day, today, SHIFT_MAX_DAYS_BACK);
    const items = (await this.repository.shiftLots(venueId, day)).map(shiftItem);
    return { date: day, currency: 'UAH', generated_at: new Date().toISOString(), totals: sumCounts(items), items };
  }

  /** The accountant export (Maria, 2026-12-15): sales and write-offs of the period as CSV. */
  async exportCsv(venueId: string, from: string, to: string): Promise<{ filename: string; csv: string }> {
    checkPeriod(from, to, JOURNAL_MAX_DAYS);
    const rows = await this.repository.exportRows(venueId, from, to);
    const lines = [
      // The 9th column «Сюрприз» is always there, also without surprises (PRD 4.14.5); the first eight do not change.
      ['Дата', 'Час', 'Тип', 'Позиція', 'Кількість', 'Ціна, ₴', 'Сума, ₴', 'Видано', 'Сюрприз'],
      ...rows.map((row) => [
        row.date,
        row.time,
        row.kind === 'sale' ? 'Продаж' : row.kind === 'refunded' ? 'Повернено' : 'Не продано',
        row.name,
        String(row.quantity),
        formatMoney(row.priceMinor),
        formatMoney(row.quantity * row.priceMinor),
        row.kind === 'write_off' ? '' : row.redeemed ? 'так' : 'ні',
        row.isSurprise ? 'так' : 'ні',
      ]),
    ];
    return { filename: `sales-${from}-${to}.csv`, csv: toCsv(lines) };
  }
}
