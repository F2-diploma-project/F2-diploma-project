import { randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { Pool } from 'pg';
import { ApiError } from '../common/api-error';
import { describeError } from '../common/describe-error';
import { PG_POOL } from '../database/database.module';
import { withTransaction } from '../database/transaction';
import type { PosProvider } from './pos-provider.port';
import { PosTokenRejectedError } from './pos-provider.port';
import { PosImportQueue } from './pos.queue';
import { PosConnectionRecord, posRepository } from './pos.repository';
import { POS_IMPORT_QUEUE, POS_PROVIDER, TOKEN_CIPHER } from './pos.tokens';
import { CURRENT_TOKEN_KEY_ID, TokenCipher } from './token-cipher';

/** The venue's POS connection. The token is checked with the POS, stored only encrypted, and never logged or returned. */
@Injectable()
export class PosService {
  private readonly logger = new Logger('Pos');

  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(POS_PROVIDER) private readonly provider: PosProvider,
    @Inject(TOKEN_CIPHER) private readonly cipher: TokenCipher,
    @Inject(POS_IMPORT_QUEUE) private readonly queue: PosImportQueue,
  ) {}

  async getConnection(venueId: string): Promise<PosConnectionRecord> {
    const connection = await posRepository.findConnection(this.pool, venueId);
    if (!connection) throw ApiError.notFound();
    return connection;
  }

  /**
   * Connects the venue (or replaces its token): the POS must accept the token first, then the encrypted token is
   * saved and the first menu import is queued (UC-1).
   */
  async connect(userId: string, venueId: string, account: string, token: string): Promise<PosConnectionRecord> {
    await this.verifyToken(userId, venueId, token);
    const encrypted = this.cipher.encrypt(token, venueId);

    const { connection, runId } = await withTransaction(this.pool, async (client) => {
      const saved = await posRepository.upsertConnection(client, venueId, account, encrypted, CURRENT_TOKEN_KEY_ID);
      const run = await posRepository.insertRun(client, venueId, 'menu', 'connect', `connect:${randomUUID()}`);
      return { connection: saved, runId: run };
    });
    this.logger.log(JSON.stringify({ event: 'pos.connected', venue_id: venueId, user_id: userId, provider: 'poster', account }));

    if (runId !== null) {
      try {
        await this.queue.enqueue({ runId, venueId });
      } catch (error) {
        // The run stays queued in the database; the connection itself is saved.
        this.logger.warn(JSON.stringify({ event: 'pos.enqueue_failed', run_id: runId, error: describeError(error) }));
      }
    }
    return connection;
  }

  private async verifyToken(userId: string, venueId: string, token: string): Promise<void> {
    try {
      await this.provider.fetchMenu(token);
    } catch (error) {
      if (error instanceof PosTokenRejectedError) {
        this.logger.warn(JSON.stringify({ event: 'pos.token_rejected', venue_id: venueId, user_id: userId }));
        throw ApiError.validation([{ field: 'token', issue: 'was rejected by the POS' }]);
      }
      this.logger.warn(JSON.stringify({ event: 'pos.verify_failed', venue_id: venueId, error: describeError(error) }));
      throw ApiError.serviceUnavailable();
    }
  }
}
