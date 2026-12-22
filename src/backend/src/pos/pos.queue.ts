import { Queue } from 'bullmq';
import { Redis } from 'ioredis';

export const POS_IMPORT_QUEUE_NAME = 'pos-import';
/** One first try and three retries (as for recognition). */
export const POS_IMPORT_ATTEMPTS = 4;
/** Exponential back-off base: the retries wait 2, 4 and 8 seconds. */
export const POS_IMPORT_BACKOFF_MS = 2000;

const CONNECTION_TIMEOUT_MS = 1000;
/** Queue.add waits for the first connection without a limit, so enqueue gets its own. */
const ENQUEUE_TIMEOUT_MS = 2000;

export interface PosImportJobData {
  /** pos_import_runs.id; also the BullMQ job id, so a repeated enqueue is ignored. */
  runId: string;
  venueId: string;
}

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

  constructor(redisUrl: string) {
    this.connection = new Redis(redisUrl, {
      connectTimeout: CONNECTION_TIMEOUT_MS,
      enableOfflineQueue: false,
      maxRetriesPerRequest: null,
    });
    this.connection.on('error', () => undefined);
    this.queue = new Queue<PosImportJobData>(POS_IMPORT_QUEUE_NAME, { connection: this.connection });
    this.queue.on('error', () => undefined);
  }

  async enqueue(data: PosImportJobData): Promise<void> {
    await withinTimeout(
      this.queue.add('import', data, {
        jobId: data.runId,
        removeOnComplete: true,
        attempts: POS_IMPORT_ATTEMPTS,
        backoff: { type: 'exponential', delay: POS_IMPORT_BACKOFF_MS },
      }),
    );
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
