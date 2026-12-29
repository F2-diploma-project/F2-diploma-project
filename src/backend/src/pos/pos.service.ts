import { randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { Pool } from 'pg';
import { ApiError } from '../common/api-error';
import { describeError } from '../common/describe-error';
import { PG_POOL } from '../database/database.module';
import { isCheckViolation, isUniqueViolation, withTransaction } from '../database/transaction';
import type { PosCatalogLink } from './pos-menu-writer.port';
import type { PosProvider } from './pos-provider.port';
import { PosTokenRejectedError } from './pos-provider.port';
import { PosImportQueue } from './pos.queue';
import { PosConnectionRecord, PosImportRunRecord, posRepository, PosSettingsPatch } from './pos.repository';
import { POS_CATALOG_LINK, POS_IMPORT_QUEUE, POS_PROVIDER, TOKEN_CIPHER } from './pos.tokens';
import { CURRENT_TOKEN_KEY_ID, SecretCipher } from '../common/secret-cipher';

/** How many times "import now" looks for the active run when its own insert lost a race to a finishing run. */
const ACTIVE_RUN_LOOKUPS = 3;

/**
 * The venue's POS connection. The token is checked with the POS, stored only encrypted, and never logged or returned.
 * The database is written first, Redis (the queue and the daily scheduler) after it; when Redis fails, the
 * `pos-maintenance` pass of the Worker aligns the schedulers and re-enqueues the queued runs.
 */
@Injectable()
export class PosService {
  private readonly logger = new Logger('Pos');

  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(POS_PROVIDER) private readonly provider: PosProvider,
    @Inject(TOKEN_CIPHER) private readonly cipher: SecretCipher,
    @Inject(POS_IMPORT_QUEUE) private readonly queue: PosImportQueue,
    @Inject(POS_CATALOG_LINK) private readonly catalog: PosCatalogLink,
  ) {}

  async getConnection(venueId: string): Promise<PosConnectionRecord> {
    const connection = await posRepository.findConnection(this.pool, venueId);
    if (!connection) throw ApiError.notFound();
    return connection;
  }

  /**
   * Connects the venue (or replaces its key): the account must not belong to another venue, the POS must accept
   * the token and confirm that it belongs to the typed account (Poster answers a token on any subdomain), then the encrypted token is saved, the first menu import is queued and the daily scheduler is set (UC-1).
   * A new account forgets the POS ids of the venue's items: they belong to the old account.
   */
  async connect(userId: string, venueId: string, typedAccount: string, token: string): Promise<PosConnectionRecord> {
    if (await posRepository.isAccountTakenElsewhere(this.pool, venueId, typedAccount)) throw this.accountTaken(userId, venueId);
    const account = await this.verifyToken(userId, venueId, typedAccount, token);
    const encrypted = this.cipher.encrypt(token, venueId);

    let saved: { connection: PosConnectionRecord; runId: string | null; accountChanged: boolean };
    try {
      saved = await withTransaction(this.pool, async (client) => {
        const previous = await posRepository.lockAccount(client, venueId);
        const accountChanged = previous !== null && previous !== account;
        if (accountChanged) await this.catalog.forgetPosIds(client, venueId);
        const connection = await posRepository.upsertConnection(client, venueId, account, encrypted, CURRENT_TOKEN_KEY_ID);
        const runId = await posRepository.insertRun(client, venueId, 'menu', 'connect', `connect:${randomUUID()}`);
        return { connection, runId, accountChanged };
      });
    } catch (error) {
      // Another venue connected the same account meanwhile (UNIQUE (provider, account)).
      if (isUniqueViolation(error)) throw this.accountTaken(userId, venueId);
      throw error;
    }
    this.logger.log(
      JSON.stringify({
        event: 'pos.connected',
        venue_id: venueId,
        user_id: userId,
        provider: 'poster',
        account,
        account_changed: saved.accountChanged,
      }),
    );

    if (saved.runId !== null) await this.enqueueOrLeave(saved.runId, venueId);
    await this.syncSchedule(venueId);
    return saved.connection;
  }

  /** Changes the import time, the pickup window or "publish immediately"; never calls the POS (UC-2). */
  async updateSettings(userId: string, venueId: string, patch: PosSettingsPatch): Promise<PosConnectionRecord> {
    let connection: PosConnectionRecord | null;
    try {
      connection = await posRepository.updateSettings(this.pool, venueId, patch);
    } catch (error) {
      // The window is checked by the database against the stored values too: pickup_to must be after pickup_from.
      if (isCheckViolation(error)) throw ApiError.validation([{ field: 'pickup_to', issue: 'must be later than pickup_from' }]);
      throw error;
    }
    if (!connection) throw ApiError.notFound();
    this.logger.log(JSON.stringify({ event: 'pos.settings_updated', venue_id: venueId, user_id: userId }));
    if (patch.importTime !== undefined) await this.syncSchedule(venueId);
    return connection;
  }

  /**
   * Disconnects (UC-3): in one transaction the connection and its token are deleted, POS items become manual and
   * queued runs are skipped; then the daily scheduler and the venue's pending jobs are removed from the queue.
   */
  async disconnect(userId: string, venueId: string): Promise<void> {
    const deleted = await withTransaction(this.pool, async (client) => {
      if ((await posRepository.lockAccount(client, venueId)) === null) return false;
      await posRepository.deleteConnection(client, venueId);
      await this.catalog.releasePosItems(client, venueId);
      await posRepository.skipQueuedRuns(client, venueId);
      return true;
    });
    if (!deleted) throw ApiError.notFound();
    this.logger.log(JSON.stringify({ event: 'pos.disconnected', venue_id: venueId, user_id: userId }));

    try {
      await this.queue.removeSchedule(venueId);
      await this.queue.removePendingJobs(venueId);
    } catch (error) {
      this.logger.warn(JSON.stringify({ event: 'pos.schedule_sync_failed', venue_id: venueId, error: describeError(error) }));
    }
  }

  /**
   * "Import now" (UC-6): queues a stock import and returns its id; while an import is active, returns that one.
   * The POS is not called here. When the queue is unavailable the new run is removed again and the request gets 503.
   */
  async importNow(userId: string, venueId: string): Promise<string> {
    for (let attempt = 0; attempt < ACTIVE_RUN_LOOKUPS; attempt += 1) {
      const runId = await posRepository.insertRunIfConnected(this.pool, venueId, 'stock', 'manual', `manual:${randomUUID()}`);
      if (runId !== null) {
        try {
          await this.queue.enqueue({ runId, venueId });
        } catch (error) {
          await posRepository.deleteQueuedRun(this.pool, runId);
          this.logger.warn(JSON.stringify({ event: 'pos.enqueue_failed', run_id: runId, error: describeError(error) }));
          throw ApiError.serviceUnavailable();
        }
        this.logger.log(JSON.stringify({ event: 'pos.import_requested', run_id: runId, venue_id: venueId, user_id: userId }));
        return runId;
      }
      if ((await posRepository.findConnection(this.pool, venueId)) === null) throw ApiError.notFound();
      const active = await posRepository.findActiveRun(this.pool, venueId);
      if (active !== null) return active;
      // The active run finished between the insert and the lookup: try again.
    }
    throw ApiError.serviceUnavailable();
  }

  /** The newest runs of the venue's journal (UC-10); also after a disconnect. */
  async listImports(venueId: string): Promise<PosImportRunRecord[]> {
    return posRepository.listRuns(this.pool, venueId);
  }

  private async enqueueOrLeave(runId: string, venueId: string): Promise<void> {
    try {
      await this.queue.enqueue({ runId, venueId });
    } catch (error) {
      // The run stays queued in the database; pos-maintenance enqueues it later.
      this.logger.warn(JSON.stringify({ event: 'pos.enqueue_failed', run_id: runId, error: describeError(error) }));
    }
  }

  /** Puts the venue's daily scheduler in line with the database; a Redis failure is left to pos-maintenance. */
  private async syncSchedule(venueId: string): Promise<void> {
    try {
      const schedule = await posRepository.findSchedule(this.pool, venueId);
      if (schedule === null) return;
      if (schedule.importTime === null) await this.queue.removeSchedule(venueId);
      else await this.queue.upsertSchedule(venueId, { importTime: schedule.importTime, timezone: schedule.timezone });
    } catch (error) {
      this.logger.warn(JSON.stringify({ event: 'pos.schedule_sync_failed', venue_id: venueId, error: describeError(error) }));
    }
  }

  private accountTaken(userId: string, venueId: string): ApiError {
    this.logger.warn(JSON.stringify({ event: 'pos.account_taken', venue_id: venueId, user_id: userId }));
    return ApiError.posAccountTaken();
  }

  /** Checks the token and returns the account Poster confirmed for it; another account than the typed one is a 400. */
  private async verifyToken(userId: string, venueId: string, account: string, token: string): Promise<string> {
    let confirmed: string;
    try {
      await this.provider.fetchMenu(token);
      confirmed = await this.provider.fetchAccount(token);
    } catch (error) {
      if (error instanceof PosTokenRejectedError) {
        this.logger.warn(JSON.stringify({ event: 'pos.token_rejected', venue_id: venueId, user_id: userId }));
        throw ApiError.validation([{ field: 'token', issue: 'was rejected by the POS' }]);
      }
      this.logger.warn(JSON.stringify({ event: 'pos.verify_failed', venue_id: venueId, error: describeError(error) }));
      throw ApiError.serviceUnavailable();
    }
    if (confirmed !== account) {
      this.logger.warn(JSON.stringify({ event: 'pos.account_mismatch', venue_id: venueId, user_id: userId, account }));
      throw ApiError.validation([{ field: 'account', issue: 'account_mismatch' }]);
    }
    return confirmed;
  }
}
