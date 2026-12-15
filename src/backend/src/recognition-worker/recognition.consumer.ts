import { Inject, Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Job, Queue, UnrecoverableError, Worker } from 'bullmq';
import { Redis } from 'ioredis';
import { Pool } from 'pg';
import { describeError } from '../common/describe-error';
import { WorkerEnv } from '../config/env';
import { PG_POOL } from '../database/database.module';
import { RECOGNITION_DLQ_NAME, RECOGNITION_QUEUE_NAME, RecognitionJobData } from '../recognition/recognition.queue';
import { ProcessRecognitionUseCase } from './process-recognition.use-case';
import {
  classifyFailure,
  DEFAULT_WORKER_OPTIONS,
  RECOGNITION_ATTEMPTS,
  RECOGNITION_WORKER_OPTIONS,
  type RecognitionWorkerOptions,
} from './retry.policy';

/** BullMQ consumer of the `recognition` queue. It has its own Redis connection: a Worker needs maxRetriesPerRequest null. */
@Injectable()
export class RecognitionConsumer implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger('RecognitionConsumer');
  private connection: Redis | undefined;
  private worker: Worker<RecognitionJobData> | undefined;
  private deadLetters: Queue<RecognitionJobData> | undefined;

  constructor(
    private readonly config: ConfigService<WorkerEnv, true>,
    @Inject(ProcessRecognitionUseCase) private readonly useCase: ProcessRecognitionUseCase,
    @Inject(PG_POOL) private readonly pool: Pool,
    @Optional()
    @Inject(RECOGNITION_WORKER_OPTIONS)
    private readonly options: RecognitionWorkerOptions = DEFAULT_WORKER_OPTIONS,
  ) {}

  onApplicationBootstrap(): void {
    this.connection = new Redis(this.config.get('REDIS_URL', { infer: true }), { maxRetriesPerRequest: null });
    this.connection.on('error', (error) => {
      this.logger.error(`Connection error: ${describeError(error)}`);
    });
    this.deadLetters = new Queue<RecognitionJobData>(RECOGNITION_DLQ_NAME, { connection: this.connection });
    this.deadLetters.on('error', (error) => {
      this.logger.error(`Dead-letter queue error: ${describeError(error)}`);
    });
    this.worker = new Worker<RecognitionJobData>(RECOGNITION_QUEUE_NAME, (job) => this.process(job), {
      connection: this.connection,
      concurrency: this.options.concurrency,
      limiter: this.options.limiter,
    });
    this.worker.on('error', (error) => {
      this.logger.error(`Worker error: ${describeError(error)}`);
    });
    this.worker.on('failed', (job, error) => {
      this.logger.error(JSON.stringify({ event: 'recognition.job_failed', job_id: job?.data.jobId, error: describeError(error) }));
    });
  }

  /** Runs one attempt. A failure is either retried by BullMQ or ends the job with an error code. */
  private async process(job: Job<RecognitionJobData>): Promise<void> {
    try {
      await this.useCase.run(job.data.jobId, { venueId: job.data.venueId });
    } catch (error) {
      const decision = classifyFailure(error, { attemptsMade: job.attemptsMade, attempts: job.opts.attempts ?? RECOGNITION_ATTEMPTS });
      if (decision.retry) throw error;
      if (decision.code !== null) {
        await this.markFailed(job.data.jobId, decision.code);
        if (decision.deadLetter) {
          await this.deadLetters?.add('recognize', job.data, { jobId: job.data.jobId });
        }
        throw new UnrecoverableError(decision.code);
      }
      throw error;
    }
  }

  private async markFailed(jobId: string, code: string): Promise<void> {
    await this.pool.query(
      `UPDATE recognition_jobs
       SET status = 'failed', error_code = $2::job_error_code, updated_at = clock_timestamp(), finished_at = clock_timestamp()
       WHERE id = $1 AND status IN ('queued', 'processing')`,
      [jobId, code],
    );
    this.logger.warn(JSON.stringify({ event: 'recognition.job_failed', job_id: jobId, error_code: code }));
  }

  async onApplicationShutdown(): Promise<void> {
    await this.worker?.close();
    await this.deadLetters?.close();
    this.connection?.disconnect();
  }
}
