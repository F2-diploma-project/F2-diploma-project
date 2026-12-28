import { Module } from '@nestjs/common';
import { DatabaseModule } from '../database/database.module';
import { fiscalCoreProviders } from '../fiscal/fiscal-settings';
import { IssueReceiptConsumer } from './issue-receipt.consumer';
import { IssueReceiptUseCase } from './issue-receipt.use-case';

/** Fiscal receipts in the Worker process: the consumer of the `fiscal-receipts` queue (PRD 6, UC-4). */
@Module({
  imports: [DatabaseModule],
  providers: [...fiscalCoreProviders, IssueReceiptUseCase, IssueReceiptConsumer],
})
export class FiscalWorkerModule {}
