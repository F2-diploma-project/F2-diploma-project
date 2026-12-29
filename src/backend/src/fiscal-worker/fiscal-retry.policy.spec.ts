import { decideAfterFailure } from './fiscal-retry.policy';

describe('fiscal retry policy (FR-FIS-06, D8)', () => {
  it.each(['credentials_rejected', 'provider_rejected', 'key_mismatch', 'disabled', 'not_connected'] as const)(
    'never repeats %s',
    (code) => {
      expect(decideAfterFailure(code, 1, 5)).toBe('fail');
    },
  );

  it.each(['provider_unavailable', 'shift_open_failed', 'bad_response', 'internal_error'] as const)(
    'repeats %s while attempts remain',
    (code) => {
      expect(decideAfterFailure(code, 1, 5)).toBe('retry');
      expect(decideAfterFailure(code, 4, 5)).toBe('retry');
    },
  );

  it('fails on the last attempt', () => {
    expect(decideAfterFailure('provider_unavailable', 5, 5)).toBe('fail');
  });
});
