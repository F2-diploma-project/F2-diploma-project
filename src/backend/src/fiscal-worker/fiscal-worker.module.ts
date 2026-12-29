import { Inject, Module, OnApplicationShutdown } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { WorkerEnv } from '../config/env';
import { DatabaseModule } from '../database/database.module';
import { fiscalCoreProviders } from '../fiscal/fiscal-settings';
import { FiscalQueue } from '../fiscal/fiscal.queue';
import { FISCAL_QUEUE } from '../fiscal/fiscal.tokens';
import { FiscalMaintenance } from './fiscal-maintenance';
import { IssueReceiptConsumer } from './issue-receipt.consumer';
import { IssueReceiptUseCase } from './issue-receipt.use-case';

/** Fiscal receipts in the Worker process: the consumer of the `fiscal-receipts` queue (PRD 6, UC-4). */
@Module({
  imports: [DatabaseModule],
  providers: [
    ...fiscalCoreProviders,
    IssueReceiptUseCase,
    IssueReceiptConsumer,
    FiscalMaintenance,
    {
      provide: FISCAL_QUEUE,
      inject: [ConfigService],
      useFactory: (config: ConfigService<WorkerEnv, true>): FiscalQueue => new FiscalQueue(config.get('REDIS_URL', { infer: true })),
    },
  ],
})
export class FiscalWorkerModule implements OnApplicationShutdown {
  constructor(@Inject(FISCAL_QUEUE) private readonly queue: FiscalQueue) {}

  async onApplicationShutdown(): Promise<void> {
    await this.queue.close();
  }
}
