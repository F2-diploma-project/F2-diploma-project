import { Inject, Injectable, Logger } from '@nestjs/common';
import { ThrottlerStorage } from '@nestjs/throttler';
import { Redis } from 'ioredis';
import { describeError } from '../common/describe-error';
import { REDIS_CLIENT } from '../redis/redis.module';

type ThrottlerStorageRecord = Awaited<ReturnType<ThrottlerStorage['increment']>>;

/**
 * Fixed-window request counters in Redis (keys `rl:*`, design doc table 2.50),
 * shared by every API process. If Redis is unreachable the request is let through:
 * Nginx limits remain in front, and the API keeps serving while the cache recovers.
 */
@Injectable()
export class RedisThrottlerStorage implements ThrottlerStorage {
  private readonly logger = new Logger('RateLimit');

  constructor(@Inject(REDIS_CLIENT) private readonly redis: Redis) {}

  /** Hits so far in the window of `key`, without counting this request; 0 if Redis is unreachable. */
  async peek(key: string): Promise<{ totalHits: number; timeToExpire: number }> {
    try {
      const result = await this.redis.multi().get(key).pttl(key).exec();
      const totalHits = Number(result?.[0]?.[1] ?? 0);
      const remainingMs = Number(result?.[1]?.[1] ?? 0);
      return { totalHits, timeToExpire: Math.max(1, Math.ceil(remainingMs / 1000)) };
    } catch (error) {
      this.logger.error(`Rate limit check skipped: ${describeError(error)}`);
      return { totalHits: 0, timeToExpire: 1 };
    }
  }

  /** Takes back one hit counted by `increment` (e.g. a reserved attempt that turned out to be a success). */
  async decrement(key: string): Promise<void> {
    try {
      // Only while the window lives: a DECR on an expired key would create a counter without expiry.
      await this.redis.eval("if redis.call('EXISTS', KEYS[1]) == 1 then return redis.call('DECR', KEYS[1]) end return 0", 1, key);
    } catch (error) {
      this.logger.error(`Rate limit release skipped: ${describeError(error)}`);
    }
  }

  async increment(key: string, ttl: number, limit: number): Promise<ThrottlerStorageRecord> {
    try {
      const result = await this.redis.multi().incr(key).pexpire(key, ttl, 'NX').pttl(key).exec();
      const totalHits = Number(result?.[0]?.[1] ?? 0);
      const remainingMs = Number(result?.[2]?.[1] ?? ttl);
      const timeToExpire = Math.max(1, Math.ceil(remainingMs / 1000));
      const isBlocked = totalHits > limit;
      return { totalHits, timeToExpire, isBlocked, timeToBlockExpire: isBlocked ? timeToExpire : 0 };
    } catch (error) {
      this.logger.error(`Rate limit check skipped: ${describeError(error)}`);
      return { totalHits: 0, timeToExpire: Math.ceil(ttl / 1000), isBlocked: false, timeToBlockExpire: 0 };
    }
  }
}
