import { PosTokenRejectedError, PosUnavailableError } from '../pos/pos-provider.port';
import { TokenKeyMismatchError } from '../common/secret-cipher';
import { POS_IMPORT_ATTEMPTS, POS_IMPORT_BACKOFF_MS } from '../pos/pos.queue';
import { classifyPosFailure, posRetryJobOptions } from './pos-retry.policy';

describe('POS import retry policy (TC-8.1-8.3)', () => {
  it('retries up to 4 attempts with exponential back-off of 2000 ms (2/4/8 s)', () => {
    const options = posRetryJobOptions();

    expect(options.attempts).toBe(4);
    expect(POS_IMPORT_ATTEMPTS).toBe(4);
    expect(options.backoff).toEqual({ type: 'exponential', delay: 2000 });
    expect(POS_IMPORT_BACKOFF_MS).toBe(2000);
    expect([1, 2, 3].map((n) => 2000 * 2 ** (n - 1))).toEqual([2000, 4000, 8000]);
  });

  it('lets the back-off delay be shortened for tests', () => {
    expect(posRetryJobOptions(25).backoff).toEqual({ type: 'exponential', delay: 25 });
  });

  describe('classifyPosFailure', () => {
    const mid = { attemptsMade: 0, attempts: 4 };
    const third = { attemptsMade: 2, attempts: 4 };
    const last = { attemptsMade: 3, attempts: 4 };

    it('retries Poster unavailable while attempts remain', () => {
      expect(classifyPosFailure(new PosUnavailableError('http'), mid)).toEqual({ retry: true });
      expect(classifyPosFailure(new PosUnavailableError('timeout'), third)).toEqual({ retry: true });
    });

    it('fails the run with pos_unavailable on the last attempt', () => {
      expect(classifyPosFailure(new PosUnavailableError('network'), last)).toEqual({ retry: false, code: 'pos_unavailable' });
    });

    it('never retries a rejected token (error 11): token_rejected on the first attempt', () => {
      expect(classifyPosFailure(new PosTokenRejectedError(), mid)).toEqual({ retry: false, code: 'token_rejected' });
    });

    it('never retries a token stored under another key id: internal_error on the first attempt', () => {
      expect(classifyPosFailure(new TokenKeyMismatchError(2), mid)).toEqual({ retry: false, code: 'internal_error' });
    });

    it('treats an unknown error as retryable and, on the last attempt, internal_error', () => {
      expect(classifyPosFailure(new Error('boom'), mid)).toEqual({ retry: true });
      expect(classifyPosFailure(new Error('boom'), last)).toEqual({ retry: false, code: 'internal_error' });
    });
  });
});
