import { Inject, Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Queue, Worker } from 'bullmq';
import { Redis } from 'ioredis';
import { describeError } from '../common/describe-error';
import { WorkerEnv } from '../config/env';
import { ClosingDiscountUseCase } from './closing-discount.use-case';

export const CLOSING_DISCOUNT_QUEUE_NAME = 'closing-discount';
export const CLOSING_DISCOUNT_INTERVAL_MS = 60_000;

/** Registers the repeating `closing-discount` BullMQ job (every minute) and runs the pass when it fires. */
@Injectable()
export class ClosingDiscountScheduler implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger('ClosingDiscount');
  private connection: Redis | undefined;
  private scheduled: Queue | undefined;
  private worker: Worker | undefined;

  constructor(
    private readonly config: ConfigService<WorkerEnv, true>,
    @Inject(ClosingDiscountUseCase) private readonly useCase: ClosingDiscountUseCase,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    this.connection = new Redis(this.config.get('REDIS_URL', { infer: true }), { maxRetriesPerRequest: null });
    this.connection.on('error', (error) => {
      this.logger.error(`Connection error: ${describeError(error)}`);
    });
    this.scheduled = new Queue(CLOSING_DISCOUNT_QUEUE_NAME, { connection: this.connection });
    this.scheduled.on('error', (error) => {
      this.logger.error(`Queue error: ${describeError(error)}`);
    });
    this.worker = new Worker(
      CLOSING_DISCOUNT_QUEUE_NAME,
      async () => {
        await this.useCase.run();
      },
      { connection: this.connection },
    );
    this.worker.on('error', (error) => {
      this.logger.error(`Worker error: ${describeError(error)}`);
    });
    this.worker.on('failed', (_job, error) => {
      this.logger.error(`Run failed: ${describeError(error)}`);
    });
    await this.scheduled.upsertJobScheduler(
      'closing-discount',
      { every: CLOSING_DISCOUNT_INTERVAL_MS },
      { opts: { removeOnComplete: true, removeOnFail: true } },
    );
  }

  async onApplicationShutdown(): Promise<void> {
    await this.worker?.close();
    await this.scheduled?.close();
    this.connection?.disconnect();
  }
}
