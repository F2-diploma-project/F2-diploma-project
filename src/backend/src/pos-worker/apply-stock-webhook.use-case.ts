import { Inject, Injectable, Logger } from '@nestjs/common';
import { Pool } from 'pg';
import { localDate } from '../common/venue-time';
import { PG_POOL } from '../database/database.module';
import { withTransaction } from '../database/transaction';
import type { PosLotWriter } from '../pos/pos-lot-writer.port';
import type { PosMenuWriter, PosStockKey } from '../pos/pos-menu-writer.port';
import { PosImportWarningCode, posRepository } from '../pos/pos.repository';
import { POS_CLOCK, POS_LOT_WRITER, POS_MENU_WRITER } from '../pos/pos.tokens';
import type { PosClock } from '../pos/pos.tokens';

/** The menu item of a Poster stock key: goods by their ingredient id, dishes by their product id. */
export function menuItemOfStockKey(elementId: string, keys: PosStockKey[]): string | null {
  const byStock = keys.find((key) => key.externalStockId === elementId);
  if (byStock) return byStock.menuItemId;
  return keys.find((key) => key.externalStockId === null && key.externalId === elementId)?.menuItemId ?? null;
}

/**
 * One Poster `stock` webhook (UC-7, PRD 4.13): lowers today's POS lot of the item to what Poster still has, minus the
 * unredeemed orders. No POS request is made. The connection is share-locked like in a stock import, so after a
 * disconnect the run is skipped without writes. Errors propagate to the consumer.
 */
@Injectable()
export class ApplyStockWebhookUseCase {
  private readonly logger = new Logger('PosWebhook');

  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(POS_MENU_WRITER) private readonly menu: PosMenuWriter,
    @Inject(POS_LOT_WRITER) private readonly lots: PosLotWriter,
    @Inject(POS_CLOCK) private readonly clock: PosClock,
  ) {}

  /** The run is already `running` (the consumer started it). */
  async run(runId: string, venueId: string): Promise<void> {
    const payload = await posRepository.findWebhookPayload(this.pool, runId);
    const outcome = await withTransaction(this.pool, async (client) => {
      const settings = await posRepository.lockConnectionForImport(client, venueId);
      if (!settings) {
        await posRepository.skipRun(client, runId);
        return null;
      }
      const counts = { created: 0, updated: 0, skipped: 0 };
      let warning: PosImportWarningCode | null = null;
      const menuItemId = payload === null ? null : menuItemOfStockKey(payload.elementId, await this.menu.listPosStockKeys(client, venueId));
      if (payload !== null && menuItemId !== null) {
        const result = await this.lots.applyPosStock(client, venueId, {
          menuItemId,
          importDate: localDate(this.clock(), settings.timezone),
          valueAbsolute: payload.valueAbsolute,
        });
        if (result.outcome === 'updated') counts.updated += 1;
        if (result.outcome === 'skipped') counts.skipped += 1;
        if (result.discrepancy) warning = 'discrepancy';
      }
      await posRepository.succeedRun(client, runId, counts, warning);
      if (warning !== null) await posRepository.markConnectionWarning(client, venueId, runId);
      return { counts, warning };
    });

    if (outcome === null) {
      this.logger.log(JSON.stringify({ event: 'pos.import_skipped', run_id: runId, venue_id: venueId, kind: 'webhook' }));
      return;
    }
    this.logger.log(
      JSON.stringify({
        event: 'pos.webhook_applied',
        run_id: runId,
        venue_id: venueId,
        updated: outcome.counts.updated,
        skipped: outcome.counts.skipped,
        warning_code: outcome.warning,
      }),
    );
  }
}
