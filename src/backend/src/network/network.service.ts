import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { Pool } from 'pg';
import { AnalyticsCache } from '../analytics/analytics-cache';
import { checkPeriod } from '../analytics/analytics-dates';
import { JOURNAL_MAX_DAYS, JOURNAL_PAGE_DEFAULT, PERIOD_DAYS, type SalesJournal, type SaleRecord, type SaleState, type SummaryPeriod } from '../analytics/analytics.dto';
import { formatMoney, toCsv } from '../analytics/csv';
import type { OperatorUser, OwnerContext } from '../auth/access-policy';
import { PasswordHasher } from '../auth/password-hasher';
import { refreshTokensRepository } from '../auth/refresh-tokens.repository';
import { ApiError } from '../common/api-error';
import { SALE_RECEIPTS_READER, type OrderReceiptView, type SaleReceiptsReader } from '../common/sale-receipts.port';
import { PG_POOL } from '../database/database.module';
import { isUniqueViolation, withTransaction } from '../database/transaction';
import { decodeVenueCursor, encodeVenueCursor } from '../lots/lot-cursor';
import { closingDiscountRepository, type ClosingDiscountSettings } from '../venue/closing-discount.repository';
import { NetworkAnalyticsRepository, type NetworkSaleRow } from './network-analytics.repository';
import type { NetworkDetailResponse, NetworkListItemResponse, NetworkOwnerResponse, NetworkSummaryResponse, OwnerNetworkResponse } from './network.dto';
import { networkRepository } from './network.repository';

export type NetworkSaleRecord = SaleRecord & { venue_id: string; venue_name: string };
export type NetworkSalesJournal = Omit<SalesJournal, 'items'> & { items: NetworkSaleRecord[] };

function saleState(row: NetworkSaleRow): SaleState {
  if (row.refunded) return 'refunded';
  if (row.redeemedAt !== null) return 'redeemed';
  return row.pickupEnded ? 'not_picked_up' : 'awaiting';
}

/**
 * Venue networks (PRD 7). The operator builds networks; an owner reads their own network only:
 * every owner method takes the network from `OwnerContext` (checked by JwtAuthGuard), never from the request body.
 */
@Injectable()
export class NetworkService {
  private readonly logger = new Logger('Security');

  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    private readonly hasher: PasswordHasher,
    private readonly analytics: NetworkAnalyticsRepository,
    private readonly cache: AnalyticsCache,
    @Optional() @Inject(SALE_RECEIPTS_READER) private readonly receipts?: SaleReceiptsReader,
  ) {}

  // --- Platform operator ---

  list(): Promise<NetworkListItemResponse[]> {
    return networkRepository.list(this.pool);
  }

  async create(operator: OperatorUser, name: string): Promise<NetworkDetailResponse> {
    const id = await networkRepository.insert(this.pool, name.trim());
    this.securityEvent('platform.network_created', operator, { network_id: id });
    return this.detail(id);
  }

  async detail(networkId: string): Promise<NetworkDetailResponse> {
    const detail = await networkRepository.detail(this.pool, networkId);
    if (!detail) throw ApiError.notFound();
    return detail;
  }

  async rename(operator: OperatorUser, networkId: string, name: string, version: number): Promise<NetworkDetailResponse> {
    await withTransaction(this.pool, async (client) => {
      const current = await networkRepository.findForUpdate(client, networkId);
      if (!current) throw ApiError.notFound();
      if (current.version !== version) throw ApiError.versionConflict(version, current.version, 'Network');
      await networkRepository.rename(client, networkId, name.trim(), version);
    });
    this.securityEvent('platform.network_renamed', operator, { network_id: networkId });
    return this.detail(networkId);
  }

  /** FR-NET-02: a venue joins one network at most; joining the same one again changes nothing. */
  async addVenue(operator: OperatorUser, networkId: string, venueId: string): Promise<NetworkDetailResponse> {
    const changed = await withTransaction(this.pool, async (client) => {
      if (!(await networkRepository.findForUpdate(client, networkId))) throw ApiError.notFound();
      const current = await networkRepository.venueNetworkForUpdate(client, venueId);
      if (current === undefined) throw ApiError.notFound();
      if (current === networkId) return false;
      if (current !== null) throw ApiError.venueInOtherNetwork();
      await networkRepository.setVenueNetwork(client, venueId, networkId);
      await networkRepository.bumpVersion(client, networkId);
      return true;
    });
    if (changed) this.securityEvent('platform.network_venue_added', operator, { network_id: networkId, venue_id: venueId });
    return this.detail(networkId);
  }

  /** The venue keeps all its data; the network's owners lose it on their next request (FR-NET-06). */
  async removeVenue(operator: OperatorUser, networkId: string, venueId: string): Promise<NetworkDetailResponse> {
    await withTransaction(this.pool, async (client) => {
      if (!(await networkRepository.findForUpdate(client, networkId))) throw ApiError.notFound();
      if ((await networkRepository.venueNetworkForUpdate(client, venueId)) !== networkId) throw ApiError.notFound();
      await networkRepository.setVenueNetwork(client, venueId, null);
      await networkRepository.bumpVersion(client, networkId);
    });
    this.securityEvent('platform.network_venue_removed', operator, { network_id: networkId, venue_id: venueId });
    return this.detail(networkId);
  }

  async addOwner(
    operator: OperatorUser,
    networkId: string,
    request: { login: string; display_name: string; password: string },
  ): Promise<NetworkOwnerResponse> {
    const passwordHash = await this.hasher.hash(request.password);
    let owner: NetworkOwnerResponse;
    try {
      owner = await withTransaction(this.pool, async (client) => {
        if (!(await networkRepository.findForUpdate(client, networkId))) throw ApiError.notFound();
        return networkRepository.insertOwner(client, networkId, { login: request.login, displayName: request.display_name, passwordHash });
      });
    } catch (error) {
      if (isUniqueViolation(error)) throw ApiError.loginTaken();
      throw error;
    }
    this.securityEvent('platform.network_owner_created', operator, { network_id: networkId, owner_id: owner.id });
    return owner;
  }

  async resetOwnerPassword(operator: OperatorUser, networkId: string, userId: string, password: string): Promise<void> {
    const passwordHash = await this.hasher.hash(password);
    const done = await withTransaction(this.pool, async (client) => {
      if (!(await networkRepository.resetOwnerPassword(client, networkId, userId, passwordHash))) return false;
      await refreshTokensRepository.revokeAllForUser(client, userId);
      return true;
    });
    if (!done) throw ApiError.notFound();
    this.securityEvent('platform.network_owner_password_reset', operator, { network_id: networkId, owner_id: userId });
  }

  /** The owner cannot log in any more; refresh tokens are revoked and JwtAuthGuard refuses their access tokens. */
  async deactivateOwner(operator: OperatorUser, networkId: string, userId: string): Promise<NetworkOwnerResponse> {
    const owner = await withTransaction(this.pool, async (client) => {
      const updated = await networkRepository.deactivateOwner(client, networkId, userId);
      if (updated) await refreshTokensRepository.revokeAllForUser(client, userId);
      return updated;
    });
    if (!owner) throw ApiError.notFound();
    this.securityEvent('platform.network_owner_deactivated', operator, { network_id: networkId, owner_id: userId });
    return owner;
  }

  // --- Network owner ---

  async ownerNetwork(owner: OwnerContext): Promise<OwnerNetworkResponse> {
    const network = await networkRepository.ownerNetwork(this.pool, owner.networkId);
    if (!network) throw ApiError.unauthorized();
    return { id: network.id, name: network.name, venues: await networkRepository.venues(this.pool, owner.networkId) };
  }

  /**
   * FR-NET-07: totals and each venue's figures. Cached for 300 s like a venue's summary; the key carries the
   * network version, which changes whenever a venue joins or leaves, so a departed venue is never served.
   */
  async summary(owner: OwnerContext, period: SummaryPeriod): Promise<NetworkSummaryResponse> {
    const network = await networkRepository.ownerNetwork(this.pool, owner.networkId);
    if (!network) throw ApiError.unauthorized();
    const key = `analytics:network:${network.id}:v${String(network.version)}:summary:${period}`;
    const hit = await this.cache.read<NetworkSummaryResponse>(key);
    if (hit) return { ...hit, cached: true };
    const venues = await this.analytics.salesSinceByVenue(network.id, PERIOD_DAYS[period]);
    const summary: NetworkSummaryResponse = {
      period,
      recovered_revenue_minor: venues.reduce((sum, venue) => sum + venue.revenueMinor, 0),
      saved_items_count: venues.reduce((sum, venue) => sum + venue.itemsCount, 0),
      currency: 'UAH',
      generated_at: new Date().toISOString(),
      cached: false,
      venues: venues.map((venue) => ({
        venue_id: venue.venueId,
        name: venue.name,
        status: venue.suspended ? 'suspended' : 'active',
        recovered_revenue_minor: venue.revenueMinor,
        saved_items_count: venue.itemsCount,
      })),
    };
    await this.cache.write(key, summary);
    return summary;
  }

  /** FR-NET-08: one journal of every venue; a venue filter outside the network is 404. */
  async sales(
    owner: OwnerContext,
    query: { from: string; to: string; venue_id?: string; state?: SaleState; cursor?: string; limit?: number },
  ): Promise<NetworkSalesJournal> {
    const { from, to, cursor, limit = JOURNAL_PAGE_DEFAULT } = query;
    checkPeriod(from, to, JOURNAL_MAX_DAYS);
    const venueId = query.venue_id ?? null;
    if (venueId !== null && !(await networkRepository.hasVenue(this.pool, owner.networkId, venueId))) throw ApiError.notFound();
    const after = cursor === undefined ? null : decodeVenueCursor(cursor);
    const [totals, days, rows] = await Promise.all([
      this.analytics.salesTotals(owner.networkId, from, to, venueId),
      this.analytics.salesDays(owner.networkId, from, to, venueId),
      this.analytics.salesPage(owner.networkId, from, to, venueId, query.state ?? null, after, limit + 1),
    ]);
    const page = rows.slice(0, limit);
    const last = page.at(-1);
    const receipts = await this.receiptsOf(page);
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
        venue_id: row.venueId,
        venue_name: row.venueName,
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
        fiscal_receipt: receipts.get(row.orderId) ?? null,
      })),
      next_cursor: rows.length > limit && last ? encodeVenueCursor(last.position) : null,
    };
  }

  /** Receipt states of a journal page, read per venue (the reader is venue-scoped); empty without the fiscal module. */
  private async receiptsOf(page: NetworkSaleRow[]): Promise<Map<string, OrderReceiptView | null>> {
    const all = new Map<string, OrderReceiptView | null>();
    if (!this.receipts || page.length === 0) return all;
    const byVenue = new Map<string, string[]>();
    for (const row of page) byVenue.set(row.venueId, [...(byVenue.get(row.venueId) ?? []), row.orderId]);
    for (const [venueId, orderIds] of byVenue) {
      for (const [orderId, receipt] of await this.receipts.findForOrders(venueId, orderIds)) all.set(orderId, receipt);
    }
    return all;
  }

  /** FR-NET-09: a venue's export with every venue of the network and a first column «Точка». */
  async exportCsv(owner: OwnerContext, from: string, to: string): Promise<{ filename: string; csv: string }> {
    checkPeriod(from, to, JOURNAL_MAX_DAYS);
    const rows = await this.analytics.exportRows(owner.networkId, from, to);
    const lines = [
      ['Точка', 'Дата', 'Час', 'Тип', 'Позиція', 'Кількість', 'Ціна, ₴', 'Сума, ₴', 'Видано', 'Сюрприз'],
      ...rows.map((row) => [
        row.venueName,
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
    return { filename: `network-sales-${from}-${to}.csv`, csv: toCsv(lines) };
  }

  /** Each venue's «Знижка до закриття», to choose the source of a copy (FR-NET-11). */
  async closingDiscounts(owner: OwnerContext): Promise<{ venueId: string; rule: ClosingDiscountSettings }[]> {
    const venues = await networkRepository.venues(this.pool, owner.networkId);
    const rules = await Promise.all(venues.map((venue) => closingDiscountRepository.find(this.pool, venue.id)));
    return venues.flatMap((venue, index) => {
      const rule = rules[index];
      return rule ? [{ venueId: venue.id, rule }] : [];
    });
  }

  /**
   * FR-NET-11: the source venue's «Знижка до закриття» replaces the rule of every other venue of the network,
   * suspended ones included (Maria, 2026-12-29), in one transaction. Lot prices are left to the closing-discount
   * job, which never raises a price (FR-CD-04, FR-CD-08).
   */
  async copyClosingDiscount(owner: OwnerContext, fromVenueId: string): Promise<{ updated_venues_count: number; rule: ClosingDiscountSettings }> {
    const result = await withTransaction(this.pool, async (client) => {
      const venues = await networkRepository.lockVenues(client, owner.networkId);
      if (!venues.includes(fromVenueId)) throw ApiError.notFound();
      const rule = await closingDiscountRepository.find(client, fromVenueId);
      if (!rule) throw ApiError.notFound();
      const targets = venues.filter((id) => id !== fromVenueId);
      for (const venueId of targets) await closingDiscountRepository.replace(client, venueId, rule.enabled, rule.steps);
      return { count: targets.length, rule };
    });
    this.logger.warn(
      JSON.stringify({ event: 'network.closing_discount_copied', owner_id: owner.userId, network_id: owner.networkId, from_venue_id: fromVenueId, venues: result.count }),
    );
    return { updated_venues_count: result.count, rule: result.rule };
  }

  /** Who did what to which object; never a password. */
  private securityEvent(event: string, operator: OperatorUser, fields: Record<string, string>): void {
    this.logger.warn(JSON.stringify({ event, operator_id: operator.userId, ...fields }));
  }
}
