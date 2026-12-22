import { Inject, Injectable, Logger } from '@nestjs/common';
import { Pool } from 'pg';
import { PG_POOL } from '../database/database.module';
import { withTransaction } from '../database/transaction';
import type { PosMenuWriter } from '../pos/pos-menu-writer.port';
import type { PosProvider } from '../pos/pos-provider.port';
import { posRepository } from '../pos/pos.repository';
import { POS_MENU_WRITER, POS_PROVIDER, TOKEN_CIPHER } from '../pos/pos.tokens';
import { TokenCipher } from '../pos/token-cipher';

/**
 * One menu import (UC-4): reads the POS menu with the venue's decrypted token and writes it to the catalog,
 * then records the counts in the journal. Errors propagate to the consumer, which decides on retries.
 */
@Injectable()
export class ImportMenuUseCase {
  private readonly logger = new Logger('PosImport');

  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(POS_PROVIDER) private readonly provider: PosProvider,
    @Inject(TOKEN_CIPHER) private readonly cipher: TokenCipher,
    @Inject(POS_MENU_WRITER) private readonly menu: PosMenuWriter,
  ) {}

  async run(runId: string): Promise<void> {
    const run = await posRepository.startRun(this.pool, runId);
    if (!run) return; // already finished, or the venue's data is gone
    const secret = await posRepository.findConnectionSecret(this.pool, run.venueId);
    if (!secret) {
      await posRepository.skipRun(this.pool, runId);
      return;
    }

    const token = this.cipher.decrypt(secret.token, run.venueId);
    const menu = await this.provider.fetchMenu(token);

    const counts = await withTransaction(this.pool, async (client) => {
      const written = await this.menu.upsertFromPos(client, run.venueId, menu.products);
      const result = { ...written, skipped: menu.skipped };
      await posRepository.succeedRun(client, runId, result);
      await posRepository.markConnectionSucceeded(client, run.venueId);
      return result;
    });
    this.logger.log(JSON.stringify({ event: 'pos.import_succeeded', run_id: runId, venue_id: run.venueId, kind: 'menu', ...counts }));
  }
}
