import { Inject, Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Job, UnrecoverableError, Worker } from 'bullmq';
import { Redis } from 'ioredis';
import { Pool } from 'pg';
import { describeError } from '../common/describe-error';
import { WorkerEnv } from '../config/env';
import { PG_POOL } from '../database/database.module';
import { PosTokenRejectedError, PosUnavailableError } from '../pos/pos-provider.port';
import { POS_IMPORT_ATTEMPTS, POS_IMPORT_QUEUE_NAME, PosImportJobData, PosImportQueue } from '../pos/pos.queue';
import { PosImportErrorCode, posRepository } from '../pos/pos.repository';
import { POS_IMPORT_QUEUE } from '../pos/pos.tokens';
import { ImportMenuUseCase } from './import-menu.use-case';

/** BullMQ consumer of the `pos-import` queue. It has its own Redis connection: a Worker needs maxRetriesPerRequest null. */
@Injectable()
export class PosImportConsumer implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger('PosImportConsumer');
  private connection: Redis | undefined;
  private worker: Worker<PosImportJobData> | undefined;

  constructor(
    private readonly config: ConfigService<WorkerEnv, true>,
    @Inject(ImportMenuUseCase) private readonly importMenu: ImportMenuUseCase,
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(POS_IMPORT_QUEUE) private readonly queue: PosImportQueue,
  ) {}

  onApplicationBootstrap(): void {
    this.connection = new Redis(this.config.get('REDIS_URL', { infer: true }), { maxRetriesPerRequest: null });
    this.connection.on('error', (error) => {
      this.logger.error(`Connection error: ${describeError(error)}`);
    });
    this.worker = new Worker<PosImportJobData>(POS_IMPORT_QUEUE_NAME, (job) => this.process(job), {
      connection: this.connection,
      concurrency: 1,
    });
    this.worker.on('error', (error) => {
      this.logger.error(`Worker error: ${describeError(error)}`);
    });
  }

  /**
   * Runs one attempt. A rejected token ends the run at once (no retries); other failures are retried by BullMQ
   * and fail the run after the last attempt. Only fixed error codes reach the journal and the log.
   */
  private async process(job: Job<PosImportJobData>): Promise<void> {
    const runId = job.data.runId;
    if (runId === undefined) {
      await this.startScheduled(job.data.venueId);
      return;
    }
    try {
      await this.importMenu.run(runId);
    } catch (error) {
      const code = errorCodeOf(error);
      const lastAttempt = job.attemptsMade + 1 >= (job.opts.attempts ?? POS_IMPORT_ATTEMPTS);
      // Only the fixed code goes to BullMQ (stored in Redis); the cause stays in memory.
      if (code !== 'token_rejected' && !lastAttempt) throw new Error(code, { cause: error });
      await this.fail(runId, code);
      throw new UnrecoverableError(code);
    }
  }

  /**
   * A job of the venue's daily scheduler: records the run of the venue's day (at most one) and queues it as an
   * ordinary job, so retries and the journal work as for any other run. A failed enqueue is left to pos-maintenance.
   */
  private async startScheduled(venueId: string): Promise<void> {
    const runId = await posRepository.insertScheduledRun(this.pool, venueId);
    if (runId === null) return; // not connected, the day already has a run, or another import is active
    try {
      await this.queue.enqueue({ runId, venueId });
    } catch (error) {
      this.logger.warn(JSON.stringify({ event: 'pos.enqueue_failed', run_id: runId, error: describeError(error) }));
    }
  }

  private async fail(runId: string, code: PosImportErrorCode): Promise<void> {
    const venueId = await posRepository.failRun(this.pool, runId, code);
    if (venueId === null) return;
    await posRepository.markConnectionFailed(this.pool, venueId, runId, code);
    const event = code === 'token_rejected' ? 'pos.token_rejected' : 'pos.import_failed';
    this.logger.warn(JSON.stringify({ event, run_id: runId, venue_id: venueId, error_code: code }));
  }

  async onApplicationShutdown(): Promise<void> {
    await this.worker?.close();
    this.connection?.disconnect();
  }
}

function errorCodeOf(error: unknown): PosImportErrorCode {
  if (error instanceof PosTokenRejectedError) return 'token_rejected';
  if (error instanceof PosUnavailableError) return 'pos_unavailable';
  return 'internal_error';
}
