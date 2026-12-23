import { CallHandler, ExecutionContext, HttpException, Injectable, NestInterceptor, PayloadTooLargeException } from '@nestjs/common';
import { catchError, Observable, throwError } from 'rxjs';
import { ApiError } from '../common/api-error';

export const MAX_IMAGE_BYTES = 10_485_760;

/**
 * Multer's limit errors become contract errors: too big is 413 with the route's own limit, any other upload problem
 * is INVALID_IMAGE. Used as a class (10 MB: recognition, venue photos) or via `uploadErrorInterceptor(limit)`.
 */
@Injectable()
export class UploadErrorInterceptor implements NestInterceptor {
  protected readonly maxBytes: number = MAX_IMAGE_BYTES;

  intercept(_context: ExecutionContext, next: CallHandler): Observable<unknown> {
    return next.handle().pipe(
      catchError((error: unknown) => {
        if (error instanceof PayloadTooLargeException) return throwError(() => ApiError.imageTooLarge(this.maxBytes));
        if (error instanceof ApiError) return throwError(() => error);
        if (error instanceof HttpException && error.getStatus() === 400) {
          return throwError(() => ApiError.invalidImage());
        }
        return throwError(() => error);
      }),
    );
  }
}

/** The same mapping with another limit; an instance, so Nest does not try to inject the number. */
export function uploadErrorInterceptor(maxBytes: number): UploadErrorInterceptor {
  return new (class extends UploadErrorInterceptor {
    protected override readonly maxBytes = maxBytes;
  })();
}
