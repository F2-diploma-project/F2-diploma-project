import { createHash } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { Redis } from 'ioredis';
import { describeError } from '../common/describe-error';
import { REDIS_CLIENT } from '../redis/redis.module';
import { LOCK_MINUTES, MAX_FAILED_ATTEMPTS } from '../users/users.repository';

const LOCK_MS = LOCK_MINUTES * 60 * 1000;

/**
 * Attempt counter for logins that match no account. It mirrors the account lock in Postgres,
 * so an unknown login also gets 423 after five attempts and responses do not reveal which logins exist.
 * Keys hold a SHA-256 of the lowercased login, never the login itself.
 */
@Injectable()
export class UnknownLoginLockout {
  private readonly logger = new Logger('Auth');

  constructor(@Inject(REDIS_CLIENT) private readonly redis: Redis) {}

  private keys(login: string): { attempts: string; lock: string } {
    const digest = createHash('sha256').update(login.toLowerCase(), 'utf8').digest('hex');
    return { attempts: `login:fail:${digest}`, lock: `login:lock:${digest}` };
  }

  /**
   * Counts an attempt before the (dummy) password check. Returns the end of the lock when the login is locked.
   * If Redis is unavailable the counter is skipped, so the answer stays the same 401 as for a real account.
   */
  async registerAttempt(login: string): Promise<Date | undefined> {
    const { attempts, lock } = this.keys(login);
    try {
      const ttl = await this.redis.pttl(lock);
      if (ttl > 0) return new Date(Date.now() + ttl);
      const result = await this.redis.multi().incr(attempts).pexpire(attempts, LOCK_MS).exec();
      const count = Number(result?.[0]?.[1] ?? 0);
      if (count >= MAX_FAILED_ATTEMPTS) {
        await this.redis.multi().set(lock, '1', 'PX', LOCK_MS).del(attempts).exec();
      }
      return undefined;
    } catch (error) {
      this.logger.error(`Unknown-login counter skipped: ${describeError(error)}`);
      return undefined;
    }
  }
}
