import { ExecutionContext, Injectable, Logger } from '@nestjs/common';
import { ThrottlerGuard, ThrottlerLimitDetail } from '@nestjs/throttler';
import { AuthenticatedUser } from '../auth/access-policy';
import { ApiClient } from '../auth/api-keys';
import { ApiError } from '../common/api-error';

/**
 * Rate limit per signed-in user (`rl:u:{user_id}`), per B2C API key (`rl:k:{key_id}`) or, on anonymous routes,
 * per client IP (`rl:ip:{ip}`). Runs after JwtAuthGuard and ApiKeyGuard, so the caller is already known.
 */
@Injectable()
export class AppThrottlerGuard extends ThrottlerGuard {
  private readonly events = new Logger('RateLimit');

  protected override getTracker(req: Record<string, unknown>): Promise<string> {
    const user = req.user as AuthenticatedUser | undefined;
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
