import { Inject, Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Queue, Worker } from 'bullmq';
import { Redis } from 'ioredis';
import { Pool } from 'pg';
import { describeError } from '../common/describe-error';
import { WorkerEnv } from '../config/env';
import { PG_POOL } from '../database/database.module';
import type { ImageStoragePort } from '../storage/image-storage.port';
import { RecognitionQueue } from '../recognition/recognition.queue';
import { RECOGNITION_QUEUE } from '../recognition/recognition.tokens';
import { IMAGE_STORAGE } from '../storage/storage.tokens';
import { maintenanceRepository } from './maintenance.repository';
import { RECOGNITION_ATTEMPTS } from './retry.policy';

export const MAINTENANCE_QUEUE_NAME = 'recognition-maintenance';
export const MAINTENANCE_CLOCK = Symbol('MAINTENANCE_CLOCK');
export const MAINTENANCE_INTERVAL_MS = 60_000;
/** A `queued` or `processing` job older than this with no live BullMQ job is considered lost. */
export const STALE_AFTER_MS = 5 * 60_000;
/** A photo this old (or older) is removed whatever the job's state. */
export const PHOTO_MAX_AGE_MS = 30 * 24 * 60 * 60_000;

export type MaintenanceClock = () => Date;

export interface MaintenanceReport {
  requeued: number;
  stuckRequeued: number;
  stuckFailed: number;
  imagesDeleted: number;
}

/**
 * One maintenance pass. A failure of Redis or storage makes the pass throw; whatever was already
 * recorded stays true, and the next pass picks up the rest.
 */
@Injectable()
export class MaintenanceUseCase {
  private readonly logger = new Logger('RecognitionMaintenance');

  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(IMAGE_STORAGE) private readonly storage: ImageStoragePort,
    @Inject(RECOGNITION_QUEUE) private readonly queue: RecognitionQueue,
    @Inject(MAINTENANCE_CLOCK) private readonly clock: MaintenanceClock,
  ) {}

  async run(): Promise<MaintenanceReport> {
    const now = this.clock();
    const staleBefore = new Date(now.getTime() - STALE_AFTER_MS);
    const report: MaintenanceReport = {
      requeued: 0,
      stuckRequeued: 0,
      stuckFailed: 0,
      imagesDeleted: 0,
    };

    for (const job of await maintenanceRepository.staleQueued(this.pool, staleBefore)) {
      if (await this.queue.isQueued(job.id)) continue;
      await this.queue.discardFinished(job.id);
      await this.queue.enqueue(job.id, job.venueId);
      if (await maintenanceRepository.markEnqueued(this.pool, job.id, now, 'queued')) report.requeued += 1;
    }

    for (const job of await maintenanceRepository.staleProcessing(this.pool, staleBefore)) {
      if (await this.queue.isQueued(job.id)) continue;
      if (job.attempts < RECOGNITION_ATTEMPTS) {
        await this.queue.discardFinished(job.id);
        await this.queue.enqueue(job.id, job.venueId);
        if (await maintenanceRepository.markEnqueued(this.pool, job.id, now, 'processing')) report.stuckRequeued += 1;
      } else if (await maintenanceRepository.markRetriesExhausted(this.pool, job.id, now)) {
        await this.queue.deadLetter(job.id, job.venueId);
        report.stuckFailed += 1;
      }
    }

    const oldBefore = new Date(now.getTime() - PHOTO_MAX_AGE_MS);
    for (const photo of await maintenanceRepository.photosToDelete(this.pool, oldBefore)) {
      await this.storage.delete(photo.imageKey);
      await maintenanceRepository.markImageDeleted(this.pool, photo.id, now);
      report.imagesDeleted += 1;
    }

    this.logger.log(
      JSON.stringify({
        event: 'recognition.maintenance',
        requeued: report.requeued,
        stuck_requeued: report.stuckRequeued,
        stuck_failed: report.stuckFailed,
        images_deleted: report.imagesDeleted,
      }),
    );
    return report;
  }
}

/** Registers the repeating `recognition-maintenance` BullMQ job and runs the pass when it fires. */
@Injectable()
export class MaintenanceScheduler implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger('RecognitionMaintenance');
  private connection: Redis | undefined;
  private scheduled: Queue | undefined;
  private worker: Worker | undefined;

  constructor(
    private readonly config: ConfigService<WorkerEnv, true>,
    @Inject(MaintenanceUseCase) private readonly useCase: MaintenanceUseCase,
    @Inject(RECOGNITION_QUEUE) private readonly queue: RecognitionQueue,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    this.connection = new Redis(this.config.get('REDIS_URL', { infer: true }), {
      maxRetriesPerRequest: null,
    });
    this.connection.on('error', (error) => {
      this.logger.error(`Connection error: ${describeError(error)}`);
    });
    this.scheduled = new Queue(MAINTENANCE_QUEUE_NAME, {
      connection: this.connection,
    });
    this.scheduled.on('error', (error) => {
      this.logger.error(`Maintenance queue error: ${describeError(error)}`);
    });
    this.worker = new Worker(
      MAINTENANCE_QUEUE_NAME,
      async () => {
        await this.useCase.run();
      },
      { connection: this.connection },
    );
    this.worker.on('error', (error) => {
      this.logger.error(`Maintenance worker error: ${describeError(error)}`);
    });
    this.worker.on('failed', (_job, error) => {
      this.logger.error(`Maintenance run failed: ${describeError(error)}`);
    });
    await this.scheduled.upsertJobScheduler('recognition-maintenance', {
      every: MAINTENANCE_INTERVAL_MS,
    });
  }

  async onApplicationShutdown(): Promise<void> {
    await this.worker?.close();
    await this.scheduled?.close();
    this.connection?.disconnect();
    await this.queue.close();
  }
}
