import { Inject, Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Job, UnrecoverableError, Worker } from 'bullmq';
import { Redis } from 'ioredis';
import { Pool } from 'pg';
import { describeError } from '../common/describe-error';
import type { WorkerEnv } from '../config/env';
import { PG_POOL } from '../database/database.module';
import { FINAL_FISCAL_ERROR_CODES, type FiscalErrorCode, FiscalProviderError } from '../fiscal/fiscal-error-codes';
import { fiscalRepository } from '../fiscal/fiscal.repository';
import { FISCAL_ATTEMPTS, FISCAL_QUEUE_NAME, type FiscalJobData } from '../fiscal/fiscal.queue';
import { IssueReceiptUseCase } from './issue-receipt.use-case';

/** The code of a failure: a provider code, or internal_error for anything else (its text stays in memory). */
function codeOf(error: unknown): FiscalErrorCode {
  return error instanceof FiscalProviderError ? error.code : 'internal_error';
}

/** BullMQ consumer of the `fiscal-receipts` queue. It has its own Redis connection: a Worker needs maxRetriesPerRequest null. */
@Injectable()
export class IssueReceiptConsumer implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger('FiscalReceiptConsumer');
  private connection: Redis | undefined;
  private worker: Worker<FiscalJobData> | undefined;

  constructor(
    private readonly config: ConfigService<WorkerEnv, true>,
    @Inject(IssueReceiptUseCase) private readonly issue: IssueReceiptUseCase,
    @Inject(PG_POOL) private readonly pool: Pool,
  ) {}

  onApplicationBootstrap(): void {
    this.connection = new Redis(this.config.get('REDIS_URL', { infer: true }), { maxRetriesPerRequest: null });
    this.connection.on('error', (error) => {
      this.logger.error(`Connection error: ${describeError(error)}`);
    });
    this.worker = new Worker<FiscalJobData>(FISCAL_QUEUE_NAME, (job) => this.process(job), {
      connection: this.connection,
      concurrency: 2,
    });
    this.worker.on('error', (error) => {
      this.logger.error(`Worker error: ${describeError(error)}`);
    });
  }

  /**
   * One attempt. A failure a repeat cannot fix, or the last attempt, fails the receipt; any other is retried by
   * BullMQ after the receipt goes back to pending. Only fixed codes reach the database, Redis and the log.
   */
  private async process(job: Job<FiscalJobData>): Promise<void> {
    const { receiptId } = job.data;
    try {
      const receipt = await this.issue.run(receiptId);
      if (receipt) this.logger.log(JSON.stringify({ event: 'fiscal.receipt_issued', receipt_id: receiptId, kind: receipt.kind }));
    } catch (error) {
      const code = codeOf(error);
      const last = job.attemptsMade + 1 >= (job.opts.attempts ?? FISCAL_ATTEMPTS);
      this.logger.warn(JSON.stringify({ event: 'fiscal.receipt_attempt_failed', receipt_id: receiptId, code, last }));
      if (FINAL_FISCAL_ERROR_CODES.has(code) || last) {
        await fiscalRepository.markFailed(this.pool, receiptId, code);
        throw new UnrecoverableError(code);
      }
      await fiscalRepository.release(this.pool, receiptId);
      throw new Error(code, { cause: error });
    }
  }

  async onApplicationShutdown(): Promise<void> {
    await this.worker?.close();
    this.connection?.disconnect();
  }
}
