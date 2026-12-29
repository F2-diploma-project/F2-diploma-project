import { FINAL_FISCAL_ERROR_CODES, type FiscalErrorCode } from '../fiscal/fiscal-error-codes';

/**
 * What follows a failed attempt (FR-FIS-06, D8): a failure a repeat cannot fix, or the last of `maxAttempts`, fails
 * the receipt; anything else waits for the next attempt (BullMQ back-off 2, 4, 8, 16 s).
 */
export function decideAfterFailure(code: FiscalErrorCode, attemptsMade: number, maxAttempts: number): 'retry' | 'fail' {
  return FINAL_FISCAL_ERROR_CODES.has(code) || attemptsMade >= maxAttempts ? 'fail' : 'retry';
}
