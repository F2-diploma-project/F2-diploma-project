import { CallHandler, ExecutionContext, HttpException, Injectable, NestInterceptor, PayloadTooLargeException } from '@nestjs/common';
import { catchError, Observable, throwError } from 'rxjs';
import { ApiError } from '../common/api-error';

export const MAX_IMAGE_BYTES = 10_485_760;

/** Multer's limit errors become contract errors: too big is 413, any other upload problem is INVALID_IMAGE. */
@Injectable()
export class UploadErrorInterceptor implements NestInterceptor {
  intercept(_context: ExecutionContext, next: CallHandler): Observable<unknown> {
    return next.handle().pipe(
      catchError((error: unknown) => {
        if (error instanceof PayloadTooLargeException) return throwError(() => ApiError.imageTooLarge(MAX_IMAGE_BYTES));
        if (error instanceof ApiError) return throwError(() => error);
        if (error instanceof HttpException && error.getStatus() === 400) {
          return throwError(() => ApiError.invalidImage());
        }
        return throwError(() => error);
      }),
    );
  }
}
