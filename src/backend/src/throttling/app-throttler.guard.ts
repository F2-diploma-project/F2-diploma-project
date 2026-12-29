import { ExecutionContext, Injectable, Logger } from '@nestjs/common';
import { ThrottlerGuard, ThrottlerLimitDetail } from '@nestjs/throttler';
import { Principal } from '../auth/access-policy';
import { ApiClient } from '../auth/api-keys';
import { ApiError } from '../common/api-error';

/**
 * Rate limit per signed-in user (`rl:u:{user_id}`), per B2C API key (`rl:k:{key_id}`) or, on anonymous routes,
 * per client IP and controller (`rl:ip:{controller}:{ip}`): each anonymous route group has its own limit
 * (sign-in 30, photos 120, Poster webhook 60 a minute), so traffic to one cannot use up another's.
 * Runs after JwtAuthGuard and ApiKeyGuard, so the caller is already known.
 */
@Injectable()
export class AppThrottlerGuard extends ThrottlerGuard {
  private readonly events = new Logger('RateLimit');

  protected override getTracker(req: Record<string, unknown>): Promise<string> {
    const user = req.user as Principal | undefined;
    const apiClient = req.apiClient as ApiClient | undefined;
    if (apiClient) return Promise.resolve(`k:${apiClient.keyId}`);
    if (user) return Promise.resolve(`u:${user.userId}`);
    return Promise.resolve(`ip:${typeof req.ip === 'string' ? req.ip : 'unknown'}`);
  }

  protected override generateKey(context: ExecutionContext, tracker: string, name: string): string {
    const scoped = tracker.startsWith('ip:') ? `ip:${context.getClass().name}:${tracker.slice(3)}` : tracker;
    return name === 'default' ? `rl:${scoped}` : `rl:${name}:${scoped}`;
  }

  protected override throwThrottlingException(
    _context: ExecutionContext,
    detail: ThrottlerLimitDetail,
  ): Promise<void> {
    this.events.warn(JSON.stringify({ event: 'rate_limit.exceeded', tracker: detail.tracker }));
    throw ApiError.rateLimited(detail.timeToBlockExpire);
  }
}
