import { HttpException, HttpStatus } from '@nestjs/common';

/** Error codes of the `Error` schema in docs/api/openapi.yaml used by this service so far. */
export type ErrorCode =
  | 'VALIDATION_ERROR'
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'INVALID_CREDENTIALS'
  | 'ACCOUNT_LOCKED'
  | 'INVALID_REFRESH_TOKEN'
  | 'LOGIN_TAKEN'
  | 'VERSION_CONFLICT'
  | 'INVALID_STATE_TRANSITION'
  | 'LOT_NOT_FOUND'
  | 'RATE_LIMITED'
  | 'SERVICE_UNAVAILABLE'
  | 'INTERNAL_ERROR';

export interface ErrorBody {
  code: ErrorCode;
  message: string;
  details?: Record<string, unknown>;
}

/** An error that is sent to the client as the contract `Error` body. */
export class ApiError extends HttpException {
  constructor(
    status: HttpStatus,
    readonly body: ErrorBody,
  ) {
    super(body, status);
  }

  static validation(fields: { field: string; issue: string }[]): ApiError {
    return new ApiError(HttpStatus.BAD_REQUEST, {
      code: 'VALIDATION_ERROR',
      message: 'Request validation failed.',
      details: { fields },
    });
  }

  static unauthorized(): ApiError {
    return new ApiError(HttpStatus.UNAUTHORIZED, {
      code: 'UNAUTHORIZED',
      message: 'Missing or invalid credentials.',
    });
  }

  static forbidden(): ApiError {
    return new ApiError(HttpStatus.FORBIDDEN, {
      code: 'FORBIDDEN',
      message: 'Role is not allowed to perform this operation.',
    });
  }

  static notFound(): ApiError {
    return new ApiError(HttpStatus.NOT_FOUND, { code: 'NOT_FOUND', message: 'Resource not found.' });
  }

  static invalidCredentials(): ApiError {
    return new ApiError(HttpStatus.UNAUTHORIZED, {
      code: 'INVALID_CREDENTIALS',
      message: 'Invalid login or password.',
    });
  }

  static accountLocked(lockedUntil: Date): ApiError {
    return new ApiError(HttpStatus.LOCKED, {
      code: 'ACCOUNT_LOCKED',
      message: 'Account is locked after repeated failed attempts.',
      details: { locked_until: lockedUntil.toISOString() },
    });
  }

  static invalidRefreshToken(): ApiError {
    return new ApiError(HttpStatus.UNAUTHORIZED, {
      code: 'INVALID_REFRESH_TOKEN',
      message: 'Refresh token is invalid or has been used.',
    });
  }

  static loginTaken(): ApiError {
    return new ApiError(HttpStatus.CONFLICT, { code: 'LOGIN_TAKEN', message: 'Login is already in use.' });
  }

  static rateLimited(retryAfterSeconds: number): ApiError {
    return new ApiError(HttpStatus.TOO_MANY_REQUESTS, {
      code: 'RATE_LIMITED',
      message: 'Rate limit exceeded.',
      details: { retry_after_seconds: retryAfterSeconds },
    });
  }

  static versionConflict(expected: number, actual: number): ApiError {
    return new ApiError(HttpStatus.CONFLICT, {
      code: 'VERSION_CONFLICT',
      message: 'Lot was modified by another request.',
      details: { expected, actual },
    });
  }

  /** `to` is omitted for a change of fields (PATCH) rather than a status transition. */
  static invalidStateTransition(current: string, to?: string): ApiError {
    return new ApiError(HttpStatus.CONFLICT, {
      code: 'INVALID_STATE_TRANSITION',
      message:
        to === undefined
          ? `Lot in status ${current} cannot be modified.`
          : `Transition from status ${current} to ${to} is not allowed.`,
      details: { current },
    });
  }

  static lotNotFound(lotId: string): ApiError {
    return new ApiError(HttpStatus.NOT_FOUND, {
      code: 'LOT_NOT_FOUND',
      message: 'Lot not found.',
      details: { lot_id: lotId },
    });
  }
}
