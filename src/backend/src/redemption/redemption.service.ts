import { Inject, Injectable, Logger } from '@nestjs/common';
import { Pool } from 'pg';
import type { AuthenticatedUser } from '../auth/access-policy';
import { ApiError } from '../common/api-error';
import { PG_POOL } from '../database/database.module';
import { withTransaction } from '../database/transaction';
import { hashQrToken } from '../orders/order-secrets';
import { RedisThrottlerStorage } from '../throttling/redis-throttler.storage';
import { OrderPreview, Redemption, RedemptionLookupRequest } from './redemption.dto';
import { PickupOrder, redemptionRepository } from './redemption.repository';

/** Manual code entry: 10 attempts a minute per employee, lookup and redeem together (openapi, Redemptions). */
const CODE_ATTEMPTS_LIMIT = 10;
const CODE_ATTEMPTS_WINDOW_MS = 60_000;

type PickupRef = { token: string } | { code: string };

/** Viewing and giving out orders by QR token or confirmation code (design doc, section 2.3.3.2). */
@Injectable()
export class RedemptionService {
  private readonly logger = new Logger('Redemption');

  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    private readonly limiter: RedisThrottlerStorage,
  ) {}

  /** The order before giving it out; changes nothing. A redeemed order is shown, not refused. */
  async lookup(user: AuthenticatedUser, body: RedemptionLookupRequest): Promise<OrderPreview> {
    const order = await this.find(user, await this.ref(user, body));
    return {
      order_id: order.orderId,
      confirmation_code: order.confirmationCode,
      lot_name: order.lotName,
      // Lots have no photo yet (design doc table 2.42), so the contract's nullable field is null.
      photo_url: null,
      quantity: order.quantity,
      unit_price_minor: order.unitPriceMinor,
      total_minor: order.unitPriceMinor * order.quantity,
      currency: order.currency,
      pickup_from: order.pickupFrom.toISOString(),
      pickup_to: order.pickupTo.toISOString(),
      status: order.usedAt === null ? 'awaiting_pickup' : 'picked_up',
      redeemed_at: order.usedAt?.toISOString() ?? null,
    };
  }

  /** Checks in the contract's order: found in the venue (404), not used (409), not expired (410). */
  async redeem(user: AuthenticatedUser, body: RedemptionLookupRequest, allowLate: boolean): Promise<Redemption> {
    const order = await this.find(user, await this.ref(user, body));
    const used = await withTransaction(this.pool, async (client) => {
      const marked = await redemptionRepository.markUsed(client, order.orderId, allowLate);
      if (marked) await redemptionRepository.logRedemption(client, order.orderId, user.userId, marked.usedAt, marked.late);
      return marked;
    });
    if (!used) throw await this.refusal(user, order.orderId);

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

  /** Exactly one of the fields; a typed code counts against the employee's attempts before any lookup. */
  private async ref(user: AuthenticatedUser, body: RedemptionLookupRequest): Promise<PickupRef> {
    const hasToken = body.token !== undefined;
    const hasCode = body.confirmation_code !== undefined;
    if (hasToken === hasCode) {
      throw ApiError.validation([{ field: 'body', issue: 'must contain exactly one of token and confirmation_code' }]);
    }
    if (body.token !== undefined) return { token: body.token };

    const attempts = await this.limiter.increment(`rl:code:u:${user.userId}`, CODE_ATTEMPTS_WINDOW_MS, CODE_ATTEMPTS_LIMIT);
    if (attempts.isBlocked) {
      this.logger.warn(JSON.stringify({ event: 'rate_limit.exceeded', tracker: `code:u:${user.userId}` }));
      throw ApiError.rateLimited(attempts.timeToBlockExpire);
    }
    return { code: body.confirmation_code ?? '' };
  }

  /** Another venue's token answers exactly like an unknown one. */
  private async find(user: AuthenticatedUser, ref: PickupRef): Promise<PickupOrder> {
    const order =
      'token' in ref
        ? await redemptionRepository.findByToken(this.pool, user.venueId, hashQrToken(ref.token))
        : await redemptionRepository.findByCode(this.pool, user.venueId, ref.code);
    if (!order) {
      this.logger.warn(JSON.stringify({ event: 'redemption.token_not_found', user_id: user.userId }));
      throw ApiError.tokenNotFound();
    }
    return order;
  }

  /** Why the token was not redeemed: reuse is checked before expiry. */
  private async refusal(user: AuthenticatedUser, orderId: string): Promise<Error> {
    const current = await redemptionRepository.findByOrder(this.pool, user.venueId, orderId);
    if (current?.usedAt) return ApiError.tokenAlreadyUsed(current.usedAt);
    if (current && current.expiresAt.getTime() <= Date.now()) return ApiError.tokenExpired(current.expiresAt);
    return new Error(`QR token of order ${orderId} was neither redeemed nor expired`);
  }
}
