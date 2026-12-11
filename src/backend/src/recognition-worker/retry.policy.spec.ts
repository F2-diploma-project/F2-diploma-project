import { UnrecoverableError } from 'bullmq';
import { DailyLimitReachedError } from './daily-budget';
import {
  classifyFailure,
  DEFAULT_WORKER_OPTIONS,
  RECOGNITION_ATTEMPTS,
  retryJobOptions,
} from './retry.policy';
import { VisionDailyQuotaError, VisionRejectedError, VisionTransientError } from './vision/vision.port';

describe('retry policy', () => {
  it('retries up to 4 attempts with exponential back-off of 2000 ms (2/4/8 s)', () => {
    const options = retryJobOptions();
    expect(options.attempts).toBe(4);
    expect(RECOGNITION_ATTEMPTS).toBe(4);
    expect(options.backoff).toEqual({ type: 'exponential', delay: 2000 });
    const delays = [1, 2, 3].map((n) => 2000 * 2 ** (n - 1));
    expect(delays).toEqual([2000, 4000, 8000]);
  });

  it('lets the back-off delay be shortened for tests', () => {
    expect(retryJobOptions(25).backoff).toEqual({ type: 'exponential', delay: 25 });
  });

  it('runs two jobs at once and at most 10 jobs per 60 seconds', () => {
    expect(DEFAULT_WORKER_OPTIONS.concurrency).toBe(2);
    expect(DEFAULT_WORKER_OPTIONS.limiter).toEqual({ max: 10, duration: 60_000 });
  });

  describe('classifyFailure', () => {
    const mid = { attemptsMade: 0, attempts: 4 };
    const last = { attemptsMade: 3, attempts: 4 };

    it('retries a transient error while attempts remain', () => {
      expect(classifyFailure(new VisionTransientError(), mid)).toEqual({ retry: true });
      expect(classifyFailure(new VisionTransientError(), { attemptsMade: 2, attempts: 4 })).toEqual({ retry: true });
    });

    it('turns a transient error on the last attempt into RETRIES_EXHAUSTED for the dead-letter queue', () => {
      expect(classifyFailure(new VisionTransientError(), last)).toEqual({
        retry: false,
        code: 'RETRIES_EXHAUSTED',
        deadLetter: true,
      });
    });

    it('treats an unknown error like a transient one', () => {
      expect(classifyFailure(new Error('boom'), mid)).toEqual({ retry: true });
      expect(classifyFailure(new Error('boom'), last)).toMatchObject({ code: 'RETRIES_EXHAUSTED' });
    });

    it('does not retry a daily provider quota or a spent own budget: DAILY_LIMIT_REACHED', () => {
      for (const error of [new VisionDailyQuotaError(), new DailyLimitReachedError()]) {
        expect(classifyFailure(error, mid)).toEqual({ retry: false, code: 'DAILY_LIMIT_REACHED', deadLetter: false });
      }
    });

    it('does not retry a rejected request: VISION_REJECTED', () => {
      expect(classifyFailure(new VisionRejectedError(), mid)).toEqual({
        retry: false,
        code: 'VISION_REJECTED',
        deadLetter: false,
      });
    });

    it('leaves an error that already failed the job alone', () => {
      expect(classifyFailure(new UnrecoverableError('SCHEMA_INVALID'), mid)).toEqual({ retry: false, code: null, deadLetter: false });
    });
  });
});
