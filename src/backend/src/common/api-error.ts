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
  | 'API_KEY_LIMIT_REACHED'
  | 'VERSION_CONFLICT'
  | 'CATEGORY_NAME_TAKEN'
  | 'CATEGORY_NOT_EMPTY'
  | 'LAST_ACTIVE_ADMIN'
  | 'INVALID_STATE_TRANSITION'
  | 'LOT_HAS_ORDERS'
  | 'LOT_NOT_DRAFT'
  | 'LOT_NOT_FOUND'
  | 'ORDER_NOT_FOUND'
  | 'FISCAL_RECEIPT_NOT_RETRYABLE'
  | 'ORDER_ALREADY_REFUNDED'
  | 'ORDER_REFUNDED'
  | 'INSUFFICIENT_QUANTITY'
  | 'LOT_NOT_AVAILABLE'
  | 'ORDER_ID_CONFLICT'
  | 'CURRENCY_MISMATCH'
  | 'PICKUP_WINDOW_CLOSED'
  | 'TOKEN_NOT_FOUND'
  | 'TOKEN_ALREADY_USED'
  | 'IDEMPOTENCY_KEY_REUSED'
  | 'TOKEN_EXPIRED'
  | 'RATE_LIMITED'
  | 'SERVICE_UNAVAILABLE'
  | 'INVALID_IMAGE'
  | 'IMAGE_TOO_LARGE'
  | 'ITEM_ALREADY_REVIEWED'
  | 'POS_ACCOUNT_TAKEN'
  | 'VENUE_IN_OTHER_NETWORK'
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

  static itemAlreadyReviewed(): ApiError {
    return new ApiError(HttpStatus.CONFLICT, {
      code: 'ITEM_ALREADY_REVIEWED',
      message: 'Item is not in pending_review state.',
    });
  }

  static posAccountTaken(): ApiError {
    return new ApiError(HttpStatus.CONFLICT, {
      code: 'POS_ACCOUNT_TAKEN',
      message: 'POS account is already connected to another venue.',
    });
  }

  /** The venue already belongs to another network (PRD 7, FR-NET-02). */
  static venueInOtherNetwork(): ApiError {
    return new ApiError(HttpStatus.CONFLICT, { code: 'VENUE_IN_OTHER_NETWORK', message: 'The venue already belongs to another network.' });
  }

  static invalidImage(): ApiError {
    return new ApiError(HttpStatus.BAD_REQUEST, {
      code: 'INVALID_IMAGE',
      message: 'Only JPEG and PNG images are accepted.',
    });
  }

  static imageTooLarge(maxBytes: number): ApiError {
    return new ApiError(HttpStatus.PAYLOAD_TOO_LARGE, {
      code: 'IMAGE_TOO_LARGE',
      message: 'Image exceeds the size limit.',
      details: { max_bytes: maxBytes },
    });
  }

  static serviceUnavailable(): ApiError {
    return new ApiError(HttpStatus.SERVICE_UNAVAILABLE, {
      code: 'SERVICE_UNAVAILABLE',
      message: 'Service is temporarily unavailable.',
    });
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

  static apiKeyLimitReached(maxActive: number): ApiError {
    return new ApiError(HttpStatus.CONFLICT, {
      code: 'API_KEY_LIMIT_REACHED',
      message: 'Too many active API keys; revoke an old one first.',
      details: { max_active: maxActive },
    });
  }

  static rateLimited(retryAfterSeconds: number): ApiError {
    return new ApiError(HttpStatus.TOO_MANY_REQUESTS, {
      code: 'RATE_LIMITED',
      message: 'Rate limit exceeded.',
      details: { retry_after_seconds: retryAfterSeconds },
    });
  }

  static versionConflict(expected: number, actual: number, resource = 'Lot'): ApiError {
    return new ApiError(HttpStatus.CONFLICT, {
      code: 'VERSION_CONFLICT',
      message: `${resource} was modified by another request.`,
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

  static categoryNameTaken(): ApiError {
    return new ApiError(HttpStatus.CONFLICT, {
      code: 'CATEGORY_NAME_TAKEN',
      message: 'Category name is already in use.',
    });
  }

  static lastActiveAdmin(): ApiError {
    return new ApiError(HttpStatus.CONFLICT, {
      code: 'LAST_ACTIVE_ADMIN',
      message: 'This is the last active admin of the venue: switch another admin on or add one first.',
    });
  }

  static categoryNotEmpty(menuItemsCount: number): ApiError {
    return new ApiError(HttpStatus.CONFLICT, {
      code: 'CATEGORY_NOT_EMPTY',
      message: 'Category contains menu items.',
      details: { menu_items_count: menuItemsCount },
    });
  }

  static lotHasOrders(): ApiError {
    return new ApiError(HttpStatus.CONFLICT, {
      code: 'LOT_HAS_ORDERS',
      message: 'Lot already has orders and can only be withdrawn.',
    });
  }

  /** Only a draft can be deleted: a published lot is kept for orders, receipts and analytics. */
  static lotNotDraft(current: string): ApiError {
    return new ApiError(HttpStatus.CONFLICT, {
      code: 'LOT_NOT_DRAFT',
      message: 'Only a draft lot can be deleted: a published lot is kept for orders, receipts and analytics.',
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

  static orderNotFound(orderId: string): ApiError {
    return new ApiError(HttpStatus.NOT_FOUND, {
      code: 'ORDER_NOT_FOUND',
      message: 'Order not found.',
      details: { order_id: orderId },
    });
  }

  static orderAlreadyRefunded(orderId: string): ApiError {
    return new ApiError(HttpStatus.CONFLICT, {
      code: 'ORDER_ALREADY_REFUNDED',
      message: 'The order is already refunded.',
      details: { order_id: orderId },
    });
  }

  static orderRefunded(orderId: string): ApiError {
    return new ApiError(HttpStatus.CONFLICT, {
      code: 'ORDER_REFUNDED',
      message: 'The order was refunded and must not be given out.',
      details: { order_id: orderId },
    });
  }

  static fiscalReceiptNotRetryable(orderId: string): ApiError {
    return new ApiError(HttpStatus.CONFLICT, {
      code: 'FISCAL_RECEIPT_NOT_RETRYABLE',
      message: 'Only a receipt that was not issued can be sent again.',
      details: { order_id: orderId },
    });
  }

  static insufficientQuantity(lotId: string, requested: number, available: number): ApiError {
    return new ApiError(HttpStatus.CONFLICT, {
      code: 'INSUFFICIENT_QUANTITY',
      message: 'Requested quantity exceeds available quantity.',
      details: { lot_id: lotId, requested, available },
    });
  }

  static lotNotAvailable(lotId: string, status: string): ApiError {
    return new ApiError(HttpStatus.CONFLICT, {
      code: 'LOT_NOT_AVAILABLE',
      message: 'Lot is not active.',
      details: { lot_id: lotId, status },
    });
  }

  static orderIdConflict(orderId: string): ApiError {
    return new ApiError(HttpStatus.CONFLICT, {
      code: 'ORDER_ID_CONFLICT',
      message: 'Order already exists with different data.',
      details: { order_id: orderId },
    });
  }

  static currencyMismatch(expected: string, received: string): ApiError {
    return new ApiError(HttpStatus.UNPROCESSABLE_ENTITY, {
      code: 'CURRENCY_MISMATCH',
      message: 'Currency must match lot currency.',
      details: { expected, received },
    });
  }

  static pickupWindowClosed(pickupTo: Date): ApiError {
    return new ApiError(HttpStatus.UNPROCESSABLE_ENTITY, {
      code: 'PICKUP_WINDOW_CLOSED',
      message: 'Pickup window for this lot has ended.',
      details: { pickup_to: pickupTo.toISOString() },
    });
  }

  static tokenNotFound(): ApiError {
    return new ApiError(HttpStatus.NOT_FOUND, { code: 'TOKEN_NOT_FOUND', message: 'Token not found.' });
  }

  static tokenAlreadyUsed(redeemedAt: Date): ApiError {
    return new ApiError(HttpStatus.CONFLICT, {
      code: 'TOKEN_ALREADY_USED',
      message: 'Token has already been redeemed.',
      // Another action gave the order out (PRD 8, FR-8.17): a resent action of the same key gets 200 instead.
      details: { redeemed_at: redeemedAt.toISOString(), by_this_action: false },
    });
  }

  /** The action key already belongs to a give-out of another employee or order; nothing about it is told. */
  static idempotencyKeyReused(): ApiError {
    return new ApiError(HttpStatus.CONFLICT, {
      code: 'IDEMPOTENCY_KEY_REUSED',
      message: 'This client_action_id was already used for another give-out.',
    });
  }

  static tokenExpired(expiredAt: Date): ApiError {
    return new ApiError(HttpStatus.GONE, {
      code: 'TOKEN_EXPIRED',
      message: 'Token has expired.',
      details: { expired_at: expiredAt.toISOString() },
    });
  }
}
