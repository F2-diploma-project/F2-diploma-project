/**
 * Error codes a receipt or a connection may hold (architecture review D8). A fixed list: provider text, which could
 * carry a key, never reaches the database, the log or a response.
 */
export const FISCAL_ERROR_CODES = [
  'not_connected',
  'disabled',
  'credentials_rejected',
  'key_mismatch',
  'shift_open_failed',
  'provider_rejected',
  'provider_unavailable',
  'bad_response',
  'internal_error',
] as const;

export type FiscalErrorCode = (typeof FISCAL_ERROR_CODES)[number];

/** Codes that a repeat cannot fix: the receipt fails at once instead of waiting for the next attempt. */
export const FINAL_FISCAL_ERROR_CODES: ReadonlySet<FiscalErrorCode> = new Set([
  'not_connected',
  'disabled',
  'credentials_rejected',
  'key_mismatch',
  'provider_rejected',
]);

/** A provider failure with only a code from the list: the message never holds what the provider said. */
export class FiscalProviderError extends Error {
  constructor(readonly code: FiscalErrorCode) {
    super(`Fiscal provider failed: ${code}`);
    this.name = 'FiscalProviderError';
  }
}

/**
 * The provider refused the access token of an authenticated call (HTTP 401): the cached cashier session is stale.
 * The Worker signs in again once; a second refusal stays credentials_rejected.
 */
export class FiscalSessionRejectedError extends FiscalProviderError {
  constructor() {
    super('credentials_rejected');
    this.name = 'FiscalSessionRejectedError';
  }
}
