import { Inject, Injectable, Logger } from '@nestjs/common';
import { Pool } from 'pg';
import { PG_POOL } from '../database/database.module';
import { withTransaction } from '../database/transaction';
import type { PosMenuWriter } from '../pos/pos-menu-writer.port';
import type { PosProvider } from '../pos/pos-provider.port';
import { posRepository } from '../pos/pos.repository';
import { POS_MENU_WRITER, POS_PROVIDER, TOKEN_CIPHER } from '../pos/pos.tokens';
import { SecretCipher } from '../common/secret-cipher';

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
    @Inject(TOKEN_CIPHER) private readonly cipher: SecretCipher,
    @Inject(POS_MENU_WRITER) private readonly menu: PosMenuWriter,
  ) {}

  /** The run is already `running` (the consumer started it). */
  async run(runId: string, venueId: string): Promise<void> {
    const run = { venueId };
    const secret = await posRepository.findConnectionSecret(this.pool, run.venueId);
    if (!secret) {
      await posRepository.skipRun(this.pool, runId);
      return;
    }

    const token = this.cipher.decrypt(secret.token, run.venueId, secret.tokenKeyId);
    const menu = await this.provider.fetchMenu(token);

    const counts = await withTransaction(this.pool, async (client) => {
      // Disconnected while the menu was being fetched: the items were released to manual ones, keep them so.
      if (!(await posRepository.lockConnectionForImport(client, run.venueId))) {
        await posRepository.skipRun(client, runId);
        return null;
      }
      const written = await this.menu.upsertFromPos(client, run.venueId, menu.products);
      const result = { ...written, skipped: menu.skipped };
      await posRepository.succeedRun(client, runId, result);
      await posRepository.markConnectionSucceeded(client, run.venueId);
      return result;
    });
    if (!counts) return;
    this.logger.log(JSON.stringify({ event: 'pos.import_succeeded', run_id: runId, venue_id: run.venueId, kind: 'menu', ...counts }));
  }
}
