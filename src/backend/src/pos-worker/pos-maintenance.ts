import { Inject, Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Queue, Worker } from 'bullmq';
import { Redis } from 'ioredis';
import { Pool } from 'pg';
import { describeError } from '../common/describe-error';
import { WorkerEnv } from '../config/env';
import { PG_POOL } from '../database/database.module';
import { cronPattern, PosImportQueue } from '../pos/pos.queue';
import { posRepository } from '../pos/pos.repository';
import { POS_IMPORT_QUEUE } from '../pos/pos.tokens';

export const POS_MAINTENANCE_QUEUE_NAME = 'pos-maintenance';
export const POS_MAINTENANCE_INTERVAL_MS = 60_000;
/** A queued run older than this with no pending BullMQ job is considered lost and is enqueued again. */
export const POS_STALE_QUEUED_AFTER_MS = 2 * 60_000;
/**
 * A running run older than this with no pending BullMQ job is considered stuck (the worker died or the database was
 * down when the last attempt failed) and is failed, so the venue's next import is no longer blocked.
 * Longer than all retries of one run together.
 */
export const POS_STALE_RUNNING_AFTER_MS = 15 * 60_000;

export interface PosMaintenanceReport {
  schedulesSet: number;
  schedulesRemoved: number;
  requeued: number;
  failedStuck: number;
}

/**
 * One maintenance pass (architecture review, D-consistency): the database is the source of truth, Redis follows it.
 * Daily schedulers are aligned with pos_connections (import time, venue timezone), schedulers of disconnected
 * venues are removed, queued runs whose job was lost (Redis was unavailable) are enqueued again, and running runs
 * left without a job (worker restart, database outage on the last attempt) are failed so they stop blocking imports.
 * A Redis failure makes the pass throw; the next pass picks up the rest.
 */
@Injectable()
export class PosMaintenanceUseCase {
  private readonly logger = new Logger('PosMaintenance');

  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(POS_IMPORT_QUEUE) private readonly queue: PosImportQueue,
  ) {}

  async run(now = new Date()): Promise<PosMaintenanceReport> {
    const report: PosMaintenanceReport = { schedulesSet: 0, schedulesRemoved: 0, requeued: 0, failedStuck: 0 };

    const existing = await this.queue.listSchedules();
    const wanted = new Set<string>();
    for (const schedule of await posRepository.listSchedules(this.pool)) {
      if (schedule.importTime === null) continue;
      wanted.add(schedule.venueId);
      const current = existing.get(schedule.venueId);
      if (current?.pattern === cronPattern(schedule.importTime) && current.tz === schedule.timezone) continue;
      await this.queue.upsertSchedule(schedule.venueId, { importTime: schedule.importTime, timezone: schedule.timezone });
      report.schedulesSet += 1;
    }
    for (const venueId of existing.keys()) {
      if (wanted.has(venueId)) continue;
      await this.queue.removeSchedule(venueId);
      report.schedulesRemoved += 1;
    }

    const staleBefore = new Date(now.getTime() - POS_STALE_QUEUED_AFTER_MS);
    for (const run of await posRepository.staleQueuedRuns(this.pool, staleBefore)) {
      if (await this.queue.isPending(run.id)) continue;
      await this.queue.discardFinished(run.id);
      await this.queue.enqueue({ runId: run.id, venueId: run.venueId });
      report.requeued += 1;
    }

    const stuckBefore = new Date(now.getTime() - POS_STALE_RUNNING_AFTER_MS);
    for (const run of await posRepository.staleRunningRuns(this.pool, stuckBefore)) {
      if (await this.queue.isPending(run.id)) continue;
      const venueId = await posRepository.failRun(this.pool, run.id, 'internal_error');
      if (venueId === null) continue;
      await posRepository.markConnectionFailed(this.pool, venueId, run.id, 'internal_error');
      report.failedStuck += 1;
    }

    if (report.schedulesSet + report.schedulesRemoved + report.requeued + report.failedStuck > 0) {
      this.logger.log(
        JSON.stringify({
          event: 'pos.maintenance',
          schedules_set: report.schedulesSet,
          schedules_removed: report.schedulesRemoved,
          requeued: report.requeued,
          failed_stuck: report.failedStuck,
        }),
      );
    }
    return report;
  }
}

/** Registers the repeating `pos-maintenance` BullMQ job (every minute) and runs the pass when it fires. */
@Injectable()
export class PosMaintenanceScheduler implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger('PosMaintenance');
  private connection: Redis | undefined;
  private scheduled: Queue | undefined;
  private worker: Worker | undefined;

  constructor(
    private readonly config: ConfigService<WorkerEnv, true>,
    @Inject(PosMaintenanceUseCase) private readonly useCase: PosMaintenanceUseCase,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    this.connection = new Redis(this.config.get('REDIS_URL', { infer: true }), { maxRetriesPerRequest: null });
    this.connection.on('error', (error) => {
      this.logger.error(`Connection error: ${describeError(error)}`);
    });
    this.scheduled = new Queue(POS_MAINTENANCE_QUEUE_NAME, { connection: this.connection });
    this.scheduled.on('error', (error) => {
      this.logger.error(`Maintenance queue error: ${describeError(error)}`);
    });
    this.worker = new Worker(
      POS_MAINTENANCE_QUEUE_NAME,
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
    await this.scheduled.upsertJobScheduler(
      'pos-maintenance',
      { every: POS_MAINTENANCE_INTERVAL_MS },
      { opts: { removeOnComplete: true, removeOnFail: true } },
    );
  }

  async onApplicationShutdown(): Promise<void> {
    await this.worker?.close();
    await this.scheduled?.close();
    this.connection?.disconnect();
  }
}
