import { Inject, Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';
import { Pool } from 'pg';
import { describeError } from '../common/describe-error';
import { PG_POOL } from '../database/database.module';
import { FISCAL_ATTEMPTS, FiscalQueue } from '../fiscal/fiscal.queue';
import { fiscalRepository } from '../fiscal/fiscal.repository';
import { FISCAL_QUEUE, FISCAL_SETTINGS, type FiscalSettings } from '../fiscal/fiscal.tokens';

const SWEEP_INTERVAL_MS = 60 * 1000;

/**
 * The maintenance pass of fiscal receipts, once a minute (FR-FIS-07, UC-4-E6): queues receipts whose enqueue was
 * lost, returns receipts stuck in `sending` (a Worker died mid-send) and fails waiting receipts when the module is
 * off. Queuing is idempotent: the job id is the receipt id.
 */
@Injectable()
export class FiscalMaintenance implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger('FiscalMaintenance');
  private timer: NodeJS.Timeout | undefined;

  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(FISCAL_SETTINGS) private readonly settings: FiscalSettings,
    @Inject(FISCAL_QUEUE) private readonly queue: FiscalQueue,
  ) {}

  onApplicationBootstrap(): void {
    this.timer = setInterval(() => {
      this.sweep().catch((error: unknown) => {
        this.logger.warn(`Sweep failed: ${describeError(error)}`);
      });
    }, SWEEP_INTERVAL_MS);
    this.timer.unref();
  }

  async sweep(): Promise<void> {
    const ids = await fiscalRepository.sweep(this.pool, this.settings.enabled, FISCAL_ATTEMPTS);
    for (const id of ids) await this.queue.enqueue(id);
    if (ids.length > 0) this.logger.log(JSON.stringify({ event: 'fiscal.sweep_requeued', count: ids.length }));
  }

  onApplicationShutdown(): void {
    clearInterval(this.timer);
  }
}
