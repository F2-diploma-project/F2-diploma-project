import { UnrecoverableError, type JobsOptions } from 'bullmq';
import { RECOGNITION_ATTEMPTS, RECOGNITION_BACKOFF_MS } from '../recognition/recognition.queue';
import { DailyLimitReachedError } from './daily-budget';
import { VisionDailyQuotaError, VisionRejectedError } from './vision/vision.port';

export { RECOGNITION_ATTEMPTS };

export interface RecognitionWorkerOptions {
  concurrency: number;
  limiter: { max: number; duration: number };
}

/** Free-tier limits: two jobs at once, ten per minute. */
export const DEFAULT_WORKER_OPTIONS: RecognitionWorkerOptions = {
  concurrency: 2,
  limiter: { max: 10, duration: 60_000 },
};
export const RECOGNITION_WORKER_OPTIONS = Symbol('RECOGNITION_WORKER_OPTIONS');

/** Retries only through BullMQ: 4 attempts, 2/4/8 s apart (the delay can be shortened for tests). */
export function retryJobOptions(backoffDelayMs: number = RECOGNITION_BACKOFF_MS): JobsOptions {
  return { attempts: RECOGNITION_ATTEMPTS, backoff: { type: 'exponential', delay: backoffDelayMs } };
}

export type FailureDecision =
  | { retry: true }
  | { retry: false; code: 'DAILY_LIMIT_REACHED' | 'VISION_REJECTED' | 'RETRIES_EXHAUSTED' | null; deadLetter: boolean };

/** Decides what a failed attempt means. `code: null` means the job was already failed by the use case. */
export function classifyFailure(error: unknown, attempt: { attemptsMade: number; attempts: number }): FailureDecision {
  if (error instanceof VisionDailyQuotaError || error instanceof DailyLimitReachedError) {
    return { retry: false, code: 'DAILY_LIMIT_REACHED', deadLetter: false };
  }
  if (error instanceof VisionRejectedError) return { retry: false, code: 'VISION_REJECTED', deadLetter: false };
  if (error instanceof UnrecoverableError) return { retry: false, code: null, deadLetter: false };
  if (attempt.attemptsMade + 1 >= attempt.attempts) return { retry: false, code: 'RETRIES_EXHAUSTED', deadLetter: true };
  return { retry: true };
}
