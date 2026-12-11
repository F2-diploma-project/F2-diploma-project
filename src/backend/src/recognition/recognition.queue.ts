import { Queue } from 'bullmq';
import { Redis } from 'ioredis';

export const RECOGNITION_QUEUE_NAME = 'recognition';
export const RECOGNITION_DLQ_NAME = 'recognition-dlq';
/** One first try and three retries. */
export const RECOGNITION_ATTEMPTS = 4;
/** Exponential back-off base: the retries wait 2, 4 and 8 seconds. */
export const RECOGNITION_BACKOFF_MS = 2000;

const CONNECTION_TIMEOUT_MS = 1000;
/** Queue.add waits for the first connection without a limit, so enqueue gets its own. */
const ENQUEUE_TIMEOUT_MS = 2000;

/** Rejects when Redis does not answer in time, so a down Redis fails a call instead of hanging it. */
async function withinTimeout<T>(work: Promise<T>): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new Error('Recognition queue is unavailable'));
    }, ENQUEUE_TIMEOUT_MS);
  });
  try {
    return await Promise.race([work, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

export interface RecognitionJobData {
  jobId: string;
  /** The job's venue as the API saw it; the worker's tenant guard compares it with the stored job (2.3.3.1). */
  venueId?: string;
}

/**
 * The producer side of the queue. It has its own Redis connection that fails fast when Redis is down
 * (enableOfflineQueue: false), so an upload gets an error instead of hanging.
 */
export class RecognitionQueue {
  private readonly connection: Redis;
  private readonly queue: Queue<RecognitionJobData>;
  private readonly deadLetters: Queue<RecognitionJobData>;

  private readonly backoffDelayMs: number;

  constructor(redisUrl: string, options: { backoffDelayMs?: number } = {}) {
    this.backoffDelayMs = options.backoffDelayMs ?? RECOGNITION_BACKOFF_MS;
    this.connection = new Redis(redisUrl, {
      connectTimeout: CONNECTION_TIMEOUT_MS,
      enableOfflineQueue: false,
      maxRetriesPerRequest: null,
    });
    // Connection errors surface as failed enqueue calls; this keeps them from becoming unhandled events.
    this.connection.on('error', () => undefined);
    this.queue = new Queue<RecognitionJobData>(RECOGNITION_QUEUE_NAME, {
      connection: this.connection,
    });
    this.deadLetters = new Queue<RecognitionJobData>(RECOGNITION_DLQ_NAME, {
      connection: this.connection,
    });
    this.queue.on('error', () => undefined);
    this.deadLetters.on('error', () => undefined);
  }

  /** Puts the job into the queue; the BullMQ job id is the recognition job id, so a repeat is ignored. */
  async enqueue(jobId: string, venueId?: string): Promise<void> {
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        reject(new Error('Recognition queue is unavailable'));
      }, ENQUEUE_TIMEOUT_MS);
    });
    try {
      await Promise.race([
        this.queue.add('recognize', venueId === undefined ? { jobId } : { jobId, venueId }, {
          jobId,
          removeOnComplete: true,
          attempts: RECOGNITION_ATTEMPTS,
          backoff: { type: 'exponential', delay: this.backoffDelayMs },
        }),
        timeout,
      ]);
    } finally {
      clearTimeout(timer);
    }
  }

  /** True while BullMQ still holds the job as waiting, delayed or active (so a retry or a running attempt counts). */
  async isQueued(jobId: string): Promise<boolean> {
    const job = await withinTimeout(this.queue.getJob(jobId));
    if (!job) return false;
    const state = await withinTimeout(job.getState());
    return state !== 'completed' && state !== 'failed' && state !== 'unknown';
  }

  /** Drops a finished BullMQ record of the job: it would make a repeat `enqueue` with the same id a no-op. */
  async discardFinished(jobId: string): Promise<void> {
    const job = await this.queue.getJob(jobId);
    if (!job) return;
    const state = await job.getState();
    if (state === 'completed' || state === 'failed') await job.remove();
  }

  /** Records a job in the dead-letter queue once (the BullMQ job id is the recognition job id). */
  async deadLetter(jobId: string, venueId?: string): Promise<void> {
    await this.deadLetters.add('recognize', venueId === undefined ? { jobId } : { jobId, venueId }, { jobId });
  }

  async close(): Promise<void> {
    // Drop the connection first: closing a queue that never connected would otherwise wait for it forever.
    this.connection.disconnect();
    await Promise.allSettled([this.queue.close(), this.deadLetters.close()]);
  }

  /** For tests and maintenance: the underlying queues. */
  get queues(): {
    main: Queue<RecognitionJobData>;
    deadLetters: Queue<RecognitionJobData>;
  } {
    return { main: this.queue, deadLetters: this.deadLetters };
  }
}
