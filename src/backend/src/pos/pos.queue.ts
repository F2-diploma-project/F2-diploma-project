import { Queue } from 'bullmq';
import { Redis } from 'ioredis';

export const POS_IMPORT_QUEUE_NAME = 'pos-import';
/** One first try and three retries (as for recognition). */
export const POS_IMPORT_ATTEMPTS = 4;
/** Exponential back-off base: the retries wait 2, 4 and 8 seconds. */
export const POS_IMPORT_BACKOFF_MS = 2000;

const CONNECTION_TIMEOUT_MS = 1000;

/** BullMQ retry options of an import job: 4 attempts, exponential back-off (2, 4, 8 s by default). */
export function posRetryJobOptions(backoffDelayMs = POS_IMPORT_BACKOFF_MS): {
  attempts: number;
  backoff: { type: 'exponential'; delay: number };
} {
  return { attempts: POS_IMPORT_ATTEMPTS, backoff: { type: 'exponential', delay: backoffDelayMs } };
}

export interface PosImportQueueOptions {
  /** Base of the exponential back-off; tests shorten it. */
  backoffDelayMs?: number;
}
/** Queue.add waits for the first connection without a limit, so enqueue gets its own. */
const ENQUEUE_TIMEOUT_MS = 2000;

export interface PosImportJobData {
  /**
   * pos_import_runs.id; also the BullMQ job id, so a repeated enqueue is ignored. Absent in the jobs of the daily
   * scheduler: the consumer creates the run of the day itself.
   */
  runId?: string;
  venueId: string;
}

/** Name of the jobs the daily scheduler of a venue produces. */
export const SCHEDULED_JOB_NAME = 'scheduled';

/** The daily import of a venue as BullMQ stores it. */
export interface PosImportSchedule {
  /** Venue local time `HH:MM`. */
  importTime: string;
  /** IANA timezone of the venue. */
  timezone: string;
}

export function schedulerKey(venueId: string): string {
  return `pos-import:${venueId}`;
}

/** `HH:MM` → the cron pattern `M H * * *` (minutes and hours without leading zeros). */
export function cronPattern(importTime: string): string {
  const [hours = '0', minutes = '0'] = importTime.split(':');
  return `${String(Number(minutes))} ${String(Number(hours))} * * *`;
}

/** States of a job that still waits for (or is in) the consumer. */
const PENDING_STATES = ['waiting', 'delayed', 'prioritized', 'waiting-children'] as const;

async function withinTimeout<T>(work: Promise<T>): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new Error('POS import queue is unavailable'));
    }, ENQUEUE_TIMEOUT_MS);
  });
  try {
    return await Promise.race([work, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The producer side of the `pos-import` queue, with its own Redis connection that fails fast when Redis is down
 * (enableOfflineQueue: false), so a request gets an error instead of hanging.
 */
export class PosImportQueue {
  private readonly connection: Redis;
  private readonly queue: Queue<PosImportJobData>;
  private readonly backoffDelayMs: number;

  constructor(redisUrl: string, options: PosImportQueueOptions = {}) {
    this.backoffDelayMs = options.backoffDelayMs ?? POS_IMPORT_BACKOFF_MS;
    this.connection = new Redis(redisUrl, {
      connectTimeout: CONNECTION_TIMEOUT_MS,
      enableOfflineQueue: false,
      maxRetriesPerRequest: null,
    });
    this.connection.on('error', () => undefined);
    this.queue = new Queue<PosImportJobData>(POS_IMPORT_QUEUE_NAME, { connection: this.connection });
    this.queue.on('error', () => undefined);
  }

  async enqueue(data: { runId: string; venueId: string }): Promise<void> {
    await withinTimeout(
      this.queue.add('import', data, {
        jobId: data.runId,
        removeOnComplete: true,
        ...posRetryJobOptions(this.backoffDelayMs),
      }),
    );
  }

  /** Creates or moves the daily scheduler `pos-import:<venueId>` (the venue's local time and timezone). */
  async upsertSchedule(venueId: string, schedule: PosImportSchedule): Promise<void> {
    await withinTimeout(
      this.queue.upsertJobScheduler(
        schedulerKey(venueId),
        { pattern: cronPattern(schedule.importTime), tz: schedule.timezone },
        {
          name: SCHEDULED_JOB_NAME,
          data: { venueId },
          opts: { removeOnComplete: true, removeOnFail: true },
        },
      ),
    );
  }

  async removeSchedule(venueId: string): Promise<void> {
    await withinTimeout(this.queue.removeJobScheduler(schedulerKey(venueId)));
  }

  /** The schedulers of the queue by venue id, for the maintenance pass. */
  async listSchedules(): Promise<Map<string, { pattern: string | null; tz: string | null }>> {
    const schedulers = await withinTimeout(this.queue.getJobSchedulers());
    const result = new Map<string, { pattern: string | null; tz: string | null }>();
    for (const scheduler of schedulers) {
      if (!scheduler.key.startsWith('pos-import:')) continue;
      result.set(scheduler.key.slice('pos-import:'.length), { pattern: scheduler.pattern ?? null, tz: scheduler.tz ?? null });
    }
    return result;
  }

  /**
   * Removes the venue's jobs that have not started yet (waiting, delayed, prioritized). A job already in the consumer
   * finishes on its own and finds no connection.
   */
  async removePendingJobs(venueId: string): Promise<number> {
    const jobs = await withinTimeout(this.queue.getJobs([...PENDING_STATES]));
    let removed = 0;
    for (const job of jobs) {
      if (job.data.venueId !== venueId) continue;
      try {
        await withinTimeout(job.remove());
        removed += 1;
      } catch {
        // The job was picked up meanwhile (locked); the consumer handles it.
      }
    }
    return removed;
  }

  /** True while the run's job waits for or is in the consumer. */
  async isPending(runId: string): Promise<boolean> {
    const job = await withinTimeout(this.queue.getJob(runId));
    if (!job) return false;
    const state = await withinTimeout(job.getState());
    return state !== 'completed' && state !== 'failed' && state !== 'unknown';
  }

  /** Drops a finished job with this id, so the id can be enqueued again. */
  async discardFinished(runId: string): Promise<void> {
    const job = await withinTimeout(this.queue.getJob(runId));
    if (!job) return;
    const state = await withinTimeout(job.getState());
    if (state === 'completed' || state === 'failed') await withinTimeout(job.remove());
  }

  async close(): Promise<void> {
    this.connection.disconnect();
    await Promise.allSettled([this.queue.close()]);
  }

  /** For tests and maintenance. */
  get raw(): Queue<PosImportJobData> {
    return this.queue;
  }
}
