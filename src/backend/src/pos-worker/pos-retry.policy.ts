import { PosTokenRejectedError, PosUnavailableError } from '../pos/pos-provider.port';
import type { PosImportErrorCode } from '../pos/pos.repository';

export { posRetryJobOptions } from '../pos/pos.queue';

/** What the consumer does with a failed attempt: let BullMQ retry it, or fail the run with a fixed code. */
export type PosFailureDecision = { retry: true } | { retry: false; code: PosImportErrorCode };

function codeOf(error: unknown): PosImportErrorCode {
  if (error instanceof PosTokenRejectedError) return 'token_rejected';
  if (error instanceof PosUnavailableError) return 'pos_unavailable';
  return 'internal_error';
}

/**
 * A rejected token (Poster error 11) fails the run at once: retrying cannot help. Any other failure is retried
 * while attempts remain and fails the run on the last one.
 */
export function classifyPosFailure(error: unknown, job: { attemptsMade: number; attempts: number }): PosFailureDecision {
  const code = codeOf(error);
  if (code === 'token_rejected') return { retry: false, code };
  const lastAttempt = job.attemptsMade + 1 >= job.attempts;
  return lastAttempt ? { retry: false, code } : { retry: true };
}
