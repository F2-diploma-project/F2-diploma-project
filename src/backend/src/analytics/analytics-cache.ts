import { Inject, Injectable, Logger } from '@nestjs/common';
import type { Redis } from 'ioredis';
import { describeError } from '../common/describe-error';
import { REDIS_CLIENT } from '../redis/redis.module';

/** Lifetime of a cached aggregate (SRS-FUN-31, docs/2_design.md table 2.50). */
export const CACHE_TTL_SECONDS = 300;

/**
 * Cache-aside over the cache Redis. A Redis failure only costs speed: reads miss, writes are skipped,
 * and PostgreSQL stays the source of truth.
 */
@Injectable()
export class AnalyticsCache {
  private readonly logger = new Logger('AnalyticsCache');

  constructor(@Inject(REDIS_CLIENT) private readonly redis: Redis) {}

  async read<T>(key: string): Promise<T | null> {
    try {
      const value = await this.redis.get(key);
      return value === null ? null : (JSON.parse(value) as T);
    } catch (error) {
      this.logger.warn(`Cache read failed, computing from the database: ${describeError(error)}`);
      return null;
    }
  }

  async write(key: string, value: unknown): Promise<void> {
    try {
      await this.redis.set(key, JSON.stringify(value), 'EX', CACHE_TTL_SECONDS);
    } catch (error) {
      this.logger.warn(`Cache write failed: ${describeError(error)}`);
    }
  }
}
