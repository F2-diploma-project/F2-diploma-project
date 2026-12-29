import { Inject, Injectable, Logger } from '@nestjs/common';
import { Pool, PoolClient } from 'pg';
import { staffLotPhotoUrl } from '../lots/lot-photo-url';
import type { AuthenticatedUser } from '../auth/access-policy';
import { ApiError } from '../common/api-error';
import { PG_POOL } from '../database/database.module';
import { isUniqueViolation, withTransaction } from '../database/transaction';
import { hashQrToken } from '../orders/order-secrets';
import { RedisThrottlerStorage } from '../throttling/redis-throttler.storage';
import { LookupRef, OrderPreview, RedeemOptions, Redemption } from './redemption.dto';
import { AnalyticsCache } from '../analytics/analytics-cache';
import { PickupOrder, redemptionRepository } from './redemption.repository';

/**
 * Manual code entry: 10 wrong codes a minute per employee, lookup and redeem together (openapi, Redemptions).
 * Only misses count, so a busy cashier typing correct codes is never slowed down.
 */
const CODE_ATTEMPTS_LIMIT = 10;
const CODE_ATTEMPTS_WINDOW_MS = 60_000;
/**
 * And 30 wrong codes an hour per venue (PRD 8, NFR-8.8): the offline fingerprint leaves about a thousand candidate
 * codes per order, so several employees together must not be able to try them all within an order's life.
 */
const VENUE_CODE_MISSES_LIMIT = 30;
const VENUE_CODE_MISSES_WINDOW_MS = 60 * 60_000;

function venueCodeMissesKey(user: AuthenticatedUser): string {
  return `rl:code:v:${user.venueId}`;
}

type PickupRef = { token: string } | { code: string };

function isActionKeyViolation(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'constraint' in error && error.constraint === 'redemption_log_client_action_id_key';
}

function codeMissesKey(user: AuthenticatedUser): string {
  return `rl:code:u:${user.userId}`;
}

/** Viewing and giving out orders by QR token or confirmation code (design doc, section 2.3.3.2). */
@Injectable()
export class RedemptionService {
  private readonly logger = new Logger('Redemption');

  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    private readonly limiter: RedisThrottlerStorage,
    private readonly analyticsCache: AnalyticsCache,
  ) {}

  /** The order before giving it out; changes nothing. A redeemed order is shown, not refused. */
  async lookup(user: AuthenticatedUser, body: LookupRef): Promise<OrderPreview> {
    const order = await this.find(user, await this.ref(user, body));
    return {
      order_id: order.orderId,
      confirmation_code: order.confirmationCode,
      lot_name: order.lotName,
      photo_url: staffLotPhotoUrl(order.lotId, order.photoKey),
      is_surprise: order.isSurprise,
      surprise_hint: order.surpriseHint,
      quantity: order.quantity,
      unit_price_minor: order.unitPriceMinor,
      total_minor: order.unitPriceMinor * order.quantity,
      currency: order.currency,
      pickup_from: order.pickupFrom.toISOString(),
      pickup_to: order.pickupTo.toISOString(),
      status: order.refunded ? 'refunded' : order.usedAt === null ? 'awaiting_pickup' : 'picked_up',
      redeemed_at: order.usedAt?.toISOString() ?? null,
    };
  }

  /** Checks in the contract's order: found in the venue (404), not used (409), not expired (410). */
  async redeem(user: AuthenticatedUser, body: LookupRef, { allowLate, clientActionId, orderId, handedOverAt }: RedeemOptions): Promise<Redemption> {
    const offline = handedOverAt !== null;
    const order = await this.find(user, await this.ref(user, body), orderId);
    let used: { usedAt: Date; late: boolean } | null;
    try {
      used = await withTransaction(this.pool, async (client) => {
        const locked = await redemptionRepository.lockOrder(client, order.orderId);
        // A resent action is answered as it was, before any check that could have changed since (refund, window).
        const earlier = clientActionId === null ? null : await this.earlierAction(client, user, order.orderId, clientActionId);
        if (earlier) return earlier;
        if (locked?.refunded) throw ApiError.orderRefunded(order.orderId);
        const at = await redemptionRepository.handOverTime(client, order.orderId, handedOverAt);
        if (!at) throw ApiError.validation([{ field: 'handed_over_at', issue: 'must be after the purchase and at most 24 hours ago' }]);
        const marked = await redemptionRepository.markUsed(client, order.orderId, allowLate, at);
        if (marked) await redemptionRepository.logRedemption(client, order.orderId, user.userId, marked.usedAt, marked.late, { clientActionId, offline });
        return marked;
      });
    } catch (error) {
      // The same key won a race on another order (different row locks): the aborted transaction is re-read anew.
      if (clientActionId === null || !isUniqueViolation(error) || !isActionKeyViolation(error)) throw error;
      used = await this.earlierAction(this.pool, user, order.orderId, clientActionId);
      if (!used) throw error;
    }
    if (!used) {
      const refusal = await this.refusal(user, order.orderId);
      if (offline && refusal instanceof ApiError && refusal.body.code === 'TOKEN_ALREADY_USED') {
        this.logger.warn(JSON.stringify({ event: 'redemption.offline_conflict', order_id: order.orderId, user_id: user.userId }));
      }
      throw refusal;
    }
    if (offline) {
      // Handed over in time by the phone's clock, but arrived after the window: kept for the audit (arch. review 3).
      if (!used.late && order.pickupTo.getTime() <= Date.now()) {
        this.logger.warn(JSON.stringify({ event: 'redemption.late_by_receipt', order_id: order.orderId, user_id: user.userId }));
      }
      await this.analyticsCache.invalidateVenue(user.venueId, await redemptionRepository.networkOf(this.pool, user.venueId));
    }

    this.logger.log(
      JSON.stringify({ event: 'order.redeemed', order_id: order.orderId, user_id: user.userId, late: used.late }),
    );
    return {
      order_id: order.orderId,
      confirmation_code: order.confirmationCode,
      lot_name: order.lotName,
      quantity: order.quantity,
      redeemed_at: used.usedAt.toISOString(),
      late: used.late,
    };
  }

  countRedeemedToday(venueId: string, userId: string): Promise<number> {
    return redemptionRepository.countRedeemedToday(this.pool, venueId, userId);
  }

  /**
   * Exactly one of the fields. A typed code takes one of the employee's and the venue's attempts before any lookup,
   * atomically, so parallel guesses cannot all slip past the limit; `find` gives the attempt back on a hit.
   */
  private async ref(user: AuthenticatedUser, body: LookupRef): Promise<PickupRef> {
    const hasToken = body.token !== undefined;
    const hasCode = body.confirmation_code !== undefined;
    if (hasToken === hasCode) {
      throw ApiError.validation([{ field: 'body', issue: 'must contain exactly one of token and confirmation_code' }]);
    }
    if (body.token !== undefined) return { token: body.token };

    const misses = await this.limiter.increment(codeMissesKey(user), CODE_ATTEMPTS_WINDOW_MS, CODE_ATTEMPTS_LIMIT);
    if (misses.isBlocked) {
      await this.limiter.decrement(codeMissesKey(user));
      this.logger.warn(JSON.stringify({ event: 'rate_limit.exceeded', tracker: `code:u:${user.userId}` }));
      throw ApiError.rateLimited(misses.timeToExpire);
    }
    const venueMisses = await this.limiter.increment(venueCodeMissesKey(user), VENUE_CODE_MISSES_WINDOW_MS, VENUE_CODE_MISSES_LIMIT);
    if (venueMisses.isBlocked) {
      await this.limiter.decrement(venueCodeMissesKey(user));
      await this.limiter.decrement(codeMissesKey(user));
      this.logger.warn(JSON.stringify({ event: 'rate_limit.venue_code_misses', venue_id: user.venueId, user_id: user.userId }));
      throw ApiError.rateLimited(venueMisses.timeToExpire);
    }
    return { code: body.confirmation_code ?? '' };
  }

  /** The give-out already recorded under this key: the same answer for the same employee and order, else 409. */
  private async earlierAction(
    db: Pool | PoolClient,
    user: AuthenticatedUser,
    orderId: string,
    clientActionId: string,
  ): Promise<{ usedAt: Date; late: boolean } | null> {
    const earlier = await redemptionRepository.findByActionKey(db, clientActionId);
    if (!earlier) return null;
    if (earlier.orderId !== orderId || earlier.cashierId !== user.userId) throw ApiError.idempotencyKeyReused();
    return { usedAt: earlier.redeemedAt, late: earlier.late };
  }

  /**
   * Another venue's token answers exactly like an unknown one; so does a code or token of another order than
   * the one the cashier saw (`expectedOrderId`, FR-8.18), and a typed code then stays counted as a missed attempt.
   */
  private async find(user: AuthenticatedUser, ref: PickupRef, expectedOrderId: string | null = null): Promise<PickupOrder> {
    const found =
      'token' in ref
        ? await redemptionRepository.findByToken(this.pool, user.venueId, hashQrToken(ref.token))
        : await redemptionRepository.findByCode(this.pool, user.venueId, ref.code);
    const order = found && (expectedOrderId === null || found.orderId === expectedOrderId) ? found : null;
    if (!order) {
      this.logger.warn(JSON.stringify({ event: 'redemption.token_not_found', user_id: user.userId }));
      throw ApiError.tokenNotFound();
    }
    if ('code' in ref) {
      await this.limiter.decrement(codeMissesKey(user));
      await this.limiter.decrement(venueCodeMissesKey(user));
    }
    return order;
  }

  /** Why the token was not redeemed: reuse before expiry, both by the database clock that markUsed used. */
  private async refusal(user: AuthenticatedUser, orderId: string): Promise<Error> {
    const current = await redemptionRepository.findByOrder(this.pool, user.venueId, orderId);
    if (current?.usedAt) return ApiError.tokenAlreadyUsed(current.usedAt);
    if (current?.expired) return ApiError.tokenExpired(current.pickupTo);
    return new Error(`QR token of order ${orderId} was neither redeemed nor expired`);
  }
}
