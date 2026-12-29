import { Queue } from 'bullmq';
import { Redis } from 'ioredis';

export const FISCAL_QUEUE_NAME = 'fiscal-receipts';
/** Attempts of one receipt (FR-FIS-06); the count is also kept in fiscal_receipts.attempts. */
export const FISCAL_ATTEMPTS = 5;
/** Exponential back-off base: the retries wait 2, 4, 8 and 16 seconds. */
export const FISCAL_BACKOFF_MS = 2000;

const CONNECTION_TIMEOUT_MS = 1000;
/** Queue.add waits for the first connection without a limit, so enqueue gets its own. */
const ENQUEUE_TIMEOUT_MS = 2000;

export interface FiscalJobData {
  /** fiscal_receipts.id; also the BullMQ job id, so a repeated enqueue of a waiting receipt is ignored. */
  receiptId: string;
}

export interface FiscalQueueOptions {
  /** Base of the exponential back-off; tests shorten it. */
  backoffDelayMs?: number;
}

async function withinTimeout<T>(work: Promise<T>): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new Error('Fiscal receipt queue is unavailable'));
    }, ENQUEUE_TIMEOUT_MS);
  });
  try {
    return await Promise.race([work, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The producer side of the `fiscal-receipts` queue, with its own Redis connection that fails fast when Redis is down
 * (enableOfflineQueue: false). A receipt is already a `pending` row before it is queued, so a failed enqueue loses
 * nothing: the maintenance pass queues it again.
 */
export class FiscalQueue {
  private readonly connection: Redis;
  private readonly queue: Queue<FiscalJobData>;
  private readonly backoffDelayMs: number;

  constructor(redisUrl: string, options: FiscalQueueOptions = {}) {
    this.backoffDelayMs = options.backoffDelayMs ?? FISCAL_BACKOFF_MS;
    this.connection = new Redis(redisUrl, {
      connectTimeout: CONNECTION_TIMEOUT_MS,
      enableOfflineQueue: false,
      maxRetriesPerRequest: null,
    });
    this.connection.on('error', () => undefined);
    this.queue = new Queue<FiscalJobData>(FISCAL_QUEUE_NAME, { connection: this.connection });
    this.queue.on('error', () => undefined);
  }

  async enqueue(receiptId: string): Promise<void> {
    await withinTimeout(
      this.queue.add(
        'issue',
        { receiptId },
        {
          jobId: receiptId,
          removeOnComplete: true,
          // A failed receipt can be queued again under the same id ("Спробувати ще раз").
          removeOnFail: true,
          attempts: FISCAL_ATTEMPTS,
          backoff: { type: 'exponential', delay: this.backoffDelayMs },
        },
      ),
    );
  }

  /** Whether BullMQ still holds a job of this receipt (waiting, delayed or active). */
  async has(receiptId: string): Promise<boolean> {
    const job = await withinTimeout(this.queue.getJob(receiptId));
    return job !== undefined;
  }

  async close(): Promise<void> {
    await this.queue.close();
    this.connection.disconnect();
  }
}
