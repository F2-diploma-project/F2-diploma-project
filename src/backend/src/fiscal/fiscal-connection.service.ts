import { Inject, Injectable, Logger } from '@nestjs/common';
import { Redis } from 'ioredis';
import { Pool } from 'pg';
import { ApiError } from '../common/api-error';
import { describeError } from '../common/describe-error';
import { SecretCipher } from '../common/secret-cipher';
import { PG_POOL } from '../database/database.module';
import { withTransaction } from '../database/transaction';
import { REDIS_CLIENT } from '../redis/redis.module';
import { FiscalProviderError } from './fiscal-error-codes';
import type { FiscalProvider } from './fiscal-provider.port';
import { type FiscalConnection, fiscalRepository } from './fiscal.repository';
import { FISCAL_CIPHER, FISCAL_PROVIDER, FISCAL_SETTINGS, type FiscalSettings } from './fiscal.tokens';

/** Connection attempts per admin: 5 in 10 minutes, so the PUT cannot be used to guess a PIN (NFR-FIS-06). */
const CONNECT_LIMIT = 5;
const CONNECT_WINDOW_SECONDS = 600;

/** The venue's cash register (UC-1 to UC-3). The keys are checked by signing in before they are saved. */
@Injectable()
export class FiscalConnectionService {
  private readonly logger = new Logger('FiscalConnection');

  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
    @Inject(FISCAL_SETTINGS) private readonly settings: FiscalSettings,
    @Inject(FISCAL_CIPHER) private readonly cipher: SecretCipher | null,
    @Inject(FISCAL_PROVIDER) private readonly provider: FiscalProvider,
  ) {}

  /** While the whole module is off its endpoints do not exist (FR-FIS-17). */
  assertEnabled(): void {
    if (!this.settings.enabled) throw ApiError.notFound();
  }

  async get(venueId: string): Promise<FiscalConnection | null> {
    return fiscalRepository.findConnection(this.pool, venueId);
  }

  async connect(userId: string, venueId: string, licenseKey: string, pinCode: string, enabled: boolean): Promise<FiscalConnection> {
    const cipher = this.cipher;
    if (!cipher) throw new Error('FISCAL_KEY_ENCRYPTION_KEY is missing while the module is on');
    await this.limitAttempts(userId);
    try {
      await this.provider.signIn({ licenseKey, pinCode });
    } catch (error) {
      if (error instanceof FiscalProviderError && error.code === 'credentials_rejected') {
        this.logger.warn(JSON.stringify({ event: 'fiscal.credentials_rejected', venue_id: venueId, user_id: userId }));
        throw ApiError.validation([{ field: 'pin_code', issue: 'credentials_rejected' }]);
      }
      this.logger.warn(JSON.stringify({ event: 'fiscal.verify_failed', venue_id: venueId, error: describeError(error) }));
      throw ApiError.serviceUnavailable();
    }
    await fiscalRepository.saveConnection(this.pool, cipher, { venueId, provider: this.settings.provider, licenseKey, pinCode, enabled });
    this.logger.log(JSON.stringify({ event: 'fiscal.connected', venue_id: venueId, user_id: userId }));
    return this.required(venueId);
  }

  /** Turning receipts off fails the receipts still waiting (code `disabled`, PRD 6.13). */
  async setEnabled(userId: string, venueId: string, enabled: boolean): Promise<FiscalConnection> {
    const changed = await withTransaction(this.pool, async (client) => {
      if (!(await fiscalRepository.setEnabled(client, venueId, enabled))) return false;
      if (!enabled) await fiscalRepository.failWaitingOfVenue(client, venueId, 'disabled');
      return true;
    });
    if (!changed) throw ApiError.notFound();
    this.logger.log(JSON.stringify({ event: 'fiscal.enabled_changed', venue_id: venueId, user_id: userId, enabled }));
    return this.required(venueId);
  }

  /** Removes the keys; issued receipts stay. Waiting receipts fail with `not_connected`. Repeats are harmless. */
  async disconnect(userId: string, venueId: string): Promise<void> {
    await withTransaction(this.pool, async (client) => {
      await fiscalRepository.failWaitingOfVenue(client, venueId, 'not_connected');
      await fiscalRepository.deleteConnection(client, venueId);
    });
    this.logger.log(JSON.stringify({ event: 'fiscal.disconnected', venue_id: venueId, user_id: userId }));
  }

  private async required(venueId: string): Promise<FiscalConnection> {
    const connection = await fiscalRepository.findConnection(this.pool, venueId);
    if (!connection) throw ApiError.notFound();
    return connection;
  }

  private async limitAttempts(userId: string): Promise<void> {
    const key = `rl:fiscal-connect:u:${userId}`;
    // The window is set before counting, so a crash between the two calls never leaves a counter without expiry.
    await this.redis.set(key, 0, 'EX', CONNECT_WINDOW_SECONDS, 'NX');
    const count = await this.redis.incr(key);
    if (count > CONNECT_LIMIT) {
      const ttl = await this.redis.ttl(key);
      this.logger.warn(JSON.stringify({ event: 'rate_limit.exceeded', tracker: `fiscal-connect:u:${userId}` }));
      throw ApiError.rateLimited(ttl > 0 ? ttl : CONNECT_WINDOW_SECONDS);
    }
  }
}
