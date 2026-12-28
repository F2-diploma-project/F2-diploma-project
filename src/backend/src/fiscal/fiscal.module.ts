import { Global, Inject, Module, OnApplicationShutdown } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SALE_RECEIPTS_WRITER } from '../common/sale-receipts.port';
import type { Env } from '../config/env';
import { DatabaseModule } from '../database/database.module';
import { fiscalCoreProviders } from './fiscal-settings';
import { FiscalQueue } from './fiscal.queue';
import { FISCAL_QUEUE } from './fiscal.tokens';
import { SaleReceiptsAdapter } from './sale-receipts.adapter';

/**
 * Fiscal receipts through a ПРРО (PRD 6), API side. Global, so the orders module can take SALE_RECEIPTS_WRITER as an
 * optional dependency without importing this module: removing it from AppModule removes receipts and nothing else.
 */
@Global()
@Module({
  imports: [DatabaseModule],
  providers: [
    ...fiscalCoreProviders,
    SaleReceiptsAdapter,
    { provide: SALE_RECEIPTS_WRITER, useExisting: SaleReceiptsAdapter },
    {
      provide: FISCAL_QUEUE,
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>): FiscalQueue => new FiscalQueue(config.get('REDIS_URL', { infer: true })),
    },
  ],
  exports: [SALE_RECEIPTS_WRITER],
})
export class FiscalModule implements OnApplicationShutdown {
  constructor(@Inject(FISCAL_QUEUE) private readonly queue: FiscalQueue) {}

  async onApplicationShutdown(): Promise<void> {
    await this.queue.close();
  }
}
