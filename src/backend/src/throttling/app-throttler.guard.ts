import { ExecutionContext, Injectable, Logger } from '@nestjs/common';
import { ThrottlerGuard, ThrottlerLimitDetail, ThrottlerRequest } from '@nestjs/throttler';
import { Principal } from '../auth/access-policy';
import { ApiClient } from '../auth/api-keys';
import { ApiError } from '../common/api-error';

/**
 * Rate limit per signed-in user (`rl:u:{user_id}`), per B2C API key (`rl:k:{key_id}`) or, on anonymous routes,
 * per client IP (`rl:ip:{ip}`). Runs after JwtAuthGuard and ApiKeyGuard, so the caller is already known.
 * A B2C key is the partner's server acting for all its buyers, so it gets its own, higher limit
 * (`B2C_KEY_REQUESTS_PER_MINUTE`; Maria, 2026-12-24, after the load test); staff keep 100 a minute.
 */
/** 600 requests a second per B2C key: room for SRS-NFR-PERF-01 (500 RPS of reads) from one partner. */
export const B2C_KEY_REQUESTS_PER_MINUTE = 36_000;

@Injectable()
export class AppThrottlerGuard extends ThrottlerGuard {
  private readonly events = new Logger('RateLimit');

  protected override handleRequest(props: ThrottlerRequest): Promise<boolean> {
    const request = props.context.switchToHttp().getRequest<Record<string, unknown>>();
    if (request.apiClient !== undefined && props.throttler.name === 'default') {
      return super.handleRequest({ ...props, limit: B2C_KEY_REQUESTS_PER_MINUTE });
    }
    return super.handleRequest(props);
  }

  protected override getTracker(req: Record<string, unknown>): Promise<string> {
    const user = req.user as Principal | undefined;
    const apiClient = req.apiClient as ApiClient | undefined;
    if (apiClient) return Promise.resolve(`k:${apiClient.keyId}`);
    if (user) return Promise.resolve(`u:${user.userId}`);
    return Promise.resolve(`ip:${typeof req.ip === 'string' ? req.ip : 'unknown'}`);
  }

  protected override generateKey(_context: ExecutionContext, tracker: string, name: string): string {
    return name === 'default' ? `rl:${tracker}` : `rl:${name}:${tracker}`;
  }

  protected override throwThrottlingException(
    _context: ExecutionContext,
    detail: ThrottlerLimitDetail,
  ): Promise<void> {
    this.events.warn(JSON.stringify({ event: 'rate_limit.exceeded', tracker: detail.tracker }));
    throw ApiError.rateLimited(detail.timeToBlockExpire);
  }
}
