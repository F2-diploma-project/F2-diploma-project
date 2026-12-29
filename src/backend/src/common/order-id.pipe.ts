import { ParseUUIDPipe } from '@nestjs/common';
import { ApiError } from './api-error';

/** The `:orderId` path parameter: a UUID, else 400 VALIDATION_ERROR on the field `orderId`. */
export const orderIdPipe = new ParseUUIDPipe({
  exceptionFactory: () => ApiError.validation([{ field: 'orderId', issue: 'must be a UUID' }]),
});
