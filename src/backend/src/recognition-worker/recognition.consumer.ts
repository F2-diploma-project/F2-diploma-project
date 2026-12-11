import { Inject, Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Worker } from 'bullmq';
import { Redis } from 'ioredis';
import { describeError } from '../common/describe-error';
import { WorkerEnv } from '../config/env';
import { RECOGNITION_QUEUE_NAME, RecognitionJobData } from '../recognition/recognition.queue';
import { ProcessRecognitionUseCase } from './process-recognition.use-case';

const CONCURRENCY = 2;

/** BullMQ consumer of the `recognition` queue. It has its own Redis connection: a Worker needs maxRetriesPerRequest null. */
@Injectable()
export class RecognitionConsumer implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger('RecognitionConsumer');
  private connection: Redis | undefined;
  private worker: Worker<RecognitionJobData> | undefined;

  constructor(
    private readonly config: ConfigService<WorkerEnv, true>,
    @Inject(ProcessRecognitionUseCase) private readonly useCase: ProcessRecognitionUseCase,
  ) {}

  onApplicationBootstrap(): void {
    this.connection = new Redis(this.config.get('REDIS_URL', { infer: true }), { maxRetriesPerRequest: null });
    this.connection.on('error', (error) => {
      this.logger.error(`Connection error: ${describeError(error)}`);
    });
    this.worker = new Worker<RecognitionJobData>(
      RECOGNITION_QUEUE_NAME,
      async (job) => {
        await this.useCase.run(job.data.jobId);
      },
      { connection: this.connection, concurrency: CONCURRENCY },
    );
    this.worker.on('error', (error) => {
      this.logger.error(`Worker error: ${describeError(error)}`);
    });
    this.worker.on('failed', (job, error) => {
      this.logger.error(JSON.stringify({ event: 'recognition.job_failed', job_id: job?.data.jobId, error: describeError(error) }));
    });
  }

  async onApplicationShutdown(): Promise<void> {
    await this.worker?.close();
    this.connection?.disconnect();
  }
}
