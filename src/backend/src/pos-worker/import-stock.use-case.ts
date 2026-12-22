import { Inject, Injectable, Logger } from '@nestjs/common';
import { Pool } from 'pg';
import { localDate, localParts, wallClockToInstant } from '../common/venue-time';
import { PG_POOL } from '../database/database.module';
import { withTransaction } from '../database/transaction';
import type { PosLotWriter } from '../pos/pos-lot-writer.port';
import type { PosMenuWriter, PosStockKey } from '../pos/pos-menu-writer.port';
import type { PosLeftover, PosProvider } from '../pos/pos-provider.port';
import { PosImportWarningCode, posRepository } from '../pos/pos.repository';
import { POS_CLOCK, POS_LOT_WRITER, POS_MENU_WRITER, POS_PROVIDER, TOKEN_CIPHER } from '../pos/pos.tokens';
import type { PosClock } from '../pos/pos.tokens';
import { TokenCipher } from '../pos/token-cipher';

interface StockCounts {
  created: number;
  updated: number;
  skipped: number;
  floorApplied: number;
  floorAboveMenu: number;
}

/**
 * Whole pieces per menu item: only leftovers in pieces (`p`), the fraction rounded down, nothing under one piece.
 * Goods are found by their stock key (Poster ingredient_id), dishes by their product id.
 */
export function piecesByMenuItem(leftovers: PosLeftover[], keys: PosStockKey[]): Map<string, number> {
  const byStockId = new Map<string, string>();
  const byExternalId = new Map<string, string>();
  for (const key of keys) {
    if (key.externalStockId !== null) byStockId.set(key.externalStockId, key.menuItemId);
    else byExternalId.set(key.externalId, key.menuItemId);
  }
  const pieces = new Map<string, number>();
  for (const leftover of leftovers) {
    if (leftover.unit !== 'p') continue;
    const whole = Math.floor(leftover.left);
    if (whole < 1) continue;
    const menuItemId = byStockId.get(leftover.stockId) ?? byExternalId.get(leftover.stockId);
    if (menuItemId === undefined) continue;
    pieces.set(menuItemId, (pieces.get(menuItemId) ?? 0) + whole);
  }
  return pieces;
}

function hoursMinutes(time: string): [number, number] {
  const [hours = '0', minutes = '0'] = time.split(':');
  return [Number(hours), Number(minutes)];
}

/**
 * One stock import (UC-5): the menu first (≤ 2 POS requests in all), then the leftovers become the lots of the venue's
 * day. Both POS reads happen before the transaction, so a POS failure writes nothing. The connection is share-locked
 * in the write transaction: after a disconnect the run is skipped without writes. Errors propagate to the consumer.
 */
@Injectable()
export class ImportStockUseCase {
  private readonly logger = new Logger('PosImport');

  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(POS_PROVIDER) private readonly provider: PosProvider,
    @Inject(TOKEN_CIPHER) private readonly cipher: TokenCipher,
    @Inject(POS_MENU_WRITER) private readonly menu: PosMenuWriter,
    @Inject(POS_LOT_WRITER) private readonly lots: PosLotWriter,
    @Inject(POS_CLOCK) private readonly clock: PosClock,
  ) {}

  /** The run is already `running` (the consumer started it). */
  async run(runId: string, venueId: string): Promise<void> {
    const secret = await posRepository.findConnectionSecret(this.pool, venueId);
    if (!secret) {
      await posRepository.skipRun(this.pool, runId);
      return;
    }
    const token = this.cipher.decrypt(secret.token, venueId);
    const menu = await this.provider.fetchMenu(token);
    const leftovers = await this.provider.fetchLeftovers(token);

    const outcome = await withTransaction(this.pool, async (client) => {
      const settings = await posRepository.lockConnectionForImport(client, venueId);
      if (!settings) {
        await posRepository.skipRun(client, runId);
        return null;
      }
      await this.menu.upsertFromPos(client, venueId, menu.products);

      const now = this.clock();
      const { year, month, day } = localParts(now, settings.timezone);
      const importDate = localDate(now, settings.timezone);
      const pickupFrom = wallClockToInstant(settings.timezone, year, month, day, ...hoursMinutes(settings.pickupFrom));
      const pickupTo = wallClockToInstant(settings.timezone, year, month, day, ...hoursMinutes(settings.pickupTo));
      const counts: StockCounts = { created: 0, updated: 0, skipped: 0, floorApplied: 0, floorAboveMenu: 0 };
      let warning: PosImportWarningCode | null = null;

      if (pickupTo.getTime() <= now.getTime()) {
        warning = 'pickup_window_passed';
      } else {
        const pieces = piecesByMenuItem(leftovers, await this.menu.listPosStockKeys(client, venueId));
        for (const [menuItemId, quantity] of pieces) {
          const lot = await this.lots.upsertFromPos(client, venueId, {
            menuItemId,
            importDate,
            quantity,
            pickupFrom,
            pickupTo,
            publish: settings.publishImmediately,
          });
          if (lot.outcome === 'created') counts.created += 1;
          if (lot.outcome === 'updated') counts.updated += 1;
          if (lot.outcome === 'skipped') counts.skipped += 1;
          if (lot.floorApplied) counts.floorApplied += 1;
          if (lot.floorAboveMenu) counts.floorAboveMenu += 1;
        }
      }
      await posRepository.succeedRun(client, runId, counts, warning);
      await posRepository.markConnectionSucceeded(client, venueId);
      if (warning !== null) await posRepository.markConnectionWarning(client, venueId, runId);
      return { counts, warning };
    });

    if (outcome === null) {
      this.logger.log(JSON.stringify({ event: 'pos.import_skipped', run_id: runId, venue_id: venueId, kind: 'stock' }));
      return;
    }
    this.logger.log(
      JSON.stringify({
        event: 'pos.import_succeeded',
        run_id: runId,
        venue_id: venueId,
        kind: 'stock',
        created: outcome.counts.created,
        updated: outcome.counts.updated,
        skipped: outcome.counts.skipped,
        floor_applied: outcome.counts.floorApplied,
        floor_above_menu: outcome.counts.floorAboveMenu,
        warning_code: outcome.warning,
      }),
    );
  }
}
