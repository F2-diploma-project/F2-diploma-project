import { Inject, Injectable, Logger } from '@nestjs/common';
import { Pool, PoolClient } from 'pg';
import { describeError } from '../common/describe-error';
import type { ConfirmedSale, SaleReceiptsWriter } from '../common/sale-receipts.port';
import { PG_POOL } from '../database/database.module';
import { fiscalRepository } from './fiscal.repository';
import { FISCAL_QUEUE, FISCAL_SETTINGS, type FiscalSettings } from './fiscal.tokens';
import { FiscalQueue } from './fiscal.queue';

/** A receipt line name is at most 255 characters (fiscal_receipts.item_name). */
const ITEM_NAME_MAX = 255;

/**
 * The fiscal module's side of SALE_RECEIPTS_WRITER: what the orders module calls when a purchase is confirmed.
 * The receipt is a row in the order's transaction; the queue only gets it after the commit and never blocks the
 * purchase (architecture review D4).
 */
@Injectable()
export class SaleReceiptsAdapter implements SaleReceiptsWriter {
  private readonly logger = new Logger('FiscalReceipts');

  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(FISCAL_SETTINGS) private readonly settings: FiscalSettings,
    @Inject(FISCAL_QUEUE) private readonly queue: FiscalQueue,
  ) {}

  async onConfirmed(client: PoolClient, sale: ConfirmedSale): Promise<void> {
    if (!this.settings.enabled) return;
    const connection = await fiscalRepository.findConnection(client, sale.venueId, 'FOR SHARE');
    if (!connection?.enabled) return;
    await fiscalRepository.insertPendingSale(client, {
      venueId: sale.venueId,
      orderId: sale.orderId,
      line: {
        code: sale.lotId,
        name: sale.lotName.slice(0, ITEM_NAME_MAX),
        quantity: sale.quantity,
        unitPriceMinor: sale.unitPriceMinor,
        totalMinor: sale.quantity * sale.unitPriceMinor,
      },
    });
  }

  async afterCommit(orderId: string): Promise<void> {
    if (!this.settings.enabled) return;
    try {
      for (const id of await fiscalRepository.pendingIdsOfOrder(this.pool, orderId)) await this.queue.enqueue(id);
    } catch (error) {
      // The receipt stays pending; the maintenance pass queues it again.
      this.logger.warn(JSON.stringify({ event: 'fiscal.enqueue_failed', order_id: orderId, error: describeError(error) }));
    }
  }
}
