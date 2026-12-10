import {
  ArgumentsHost,
  BadRequestException,
  Catch,
  ExceptionFilter,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Logger,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { ApiError, ErrorBody } from './api-error';
import { describeError } from './describe-error';
import { HttpResponse } from './http-types';

const INTERNAL_ERROR: ErrorBody = { code: 'INTERNAL_ERROR', message: 'Unexpected server error.' };

/**
 * Turns every exception into the contract `Error` body, without stack traces or database messages.
 * An HttpException that already carries its own body (e.g. the 503 health report) is sent as is.
 */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger('Exceptions');

  catch(exception: unknown, host: ArgumentsHost): void {
    const response = host.switchToHttp().getResponse<HttpResponse>();
    const [status, body] = this.toResponse(exception);
    // Every 429 tells the client when to try again (contract `TooManyRequests`).
    const retryAfter = exception instanceof ApiError ? exception.body.details?.retry_after_seconds : undefined;
    if (typeof retryAfter === 'number') response.setHeader('Retry-After', retryAfter);
    response.status(status).json(body);
  }

  private toResponse(exception: unknown): [number, unknown] {
    if (exception instanceof ApiError) return [exception.getStatus(), exception.body];
    if (exception instanceof NotFoundException) return [HttpStatus.NOT_FOUND, ApiError.notFound().body];
    if (exception instanceof UnauthorizedException) return [HttpStatus.UNAUTHORIZED, ApiError.unauthorized().body];
    if (exception instanceof ForbiddenException) return [HttpStatus.FORBIDDEN, ApiError.forbidden().body];
    if (exception instanceof BadRequestException) return [HttpStatus.BAD_REQUEST, ApiError.validation([]).body];
    if (exception instanceof HttpException) return [exception.getStatus(), exception.getResponse()];

    this.logger.error(`Unhandled error: ${describeError(exception)}`);
    return [HttpStatus.INTERNAL_SERVER_ERROR, INTERNAL_ERROR];
  }
}
