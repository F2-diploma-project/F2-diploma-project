import {
  CallHandler,
  Body,
  Controller,
  ExecutionContext,
  Get,
  HttpCode,
  HttpException,
  HttpStatus,
  Injectable,
  NestInterceptor,
  Param,
  ParseUUIDPipe,
  PayloadTooLargeException,
  Post,
  Res,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { catchError, Observable, throwError } from 'rxjs';
import { FileInterceptor } from '@nestjs/platform-express';
import type { AuthenticatedUser } from '../auth/access-policy';
import { CurrentUser, Roles } from '../auth/access-policy';
import { ApiError } from '../common/api-error';
import type { HttpResponse } from '../common/http-types';
import {
  RecognitionItemResponse,
  RecognitionJobAcceptedResponse,
  RecognitionJobResponse,
  ReviewRequest,
  toItemResponse,
  toJobResponse,
} from './recognition.dto';
import { RecognitionService } from './recognition.service';

export const MAX_IMAGE_BYTES = 10_485_760;

export const itemIdPipe = new ParseUUIDPipe({
  exceptionFactory: () => ApiError.validation([{ field: 'itemId', issue: 'must be a UUID' }]),
});

export const jobIdPipe = new ParseUUIDPipe({
  exceptionFactory: () => ApiError.validation([{ field: 'jobId', issue: 'must be a UUID' }]),
});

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

interface UploadedImage {
  buffer: Buffer;
}

/** Photo recognition for the staff app (`x-required-roles: [admin, cashier]`). */
@Controller('v1/venue/recognition-jobs')
@Roles('admin', 'cashier')
export class VenueRecognitionController {
  constructor(private readonly recognition: RecognitionService) {}

  @Post()
  @HttpCode(HttpStatus.ACCEPTED)
  @UseInterceptors(
    UploadErrorInterceptor,
    FileInterceptor('image', {
      limits: { fileSize: MAX_IMAGE_BYTES, files: 1, fields: 0, parts: 2 },
    }),
  )
  async create(
    @CurrentUser() user: AuthenticatedUser,
    @UploadedFile() file: UploadedImage | undefined,
    @Res({ passthrough: true }) response: HttpResponse,
  ): Promise<RecognitionJobAcceptedResponse> {
    const jobId = await this.recognition.createJob(user.userId, user.venueId, file?.buffer);
    response.setHeader('Location', `/v1/venue/recognition-jobs/${jobId}`);
    return { job_id: jobId, status: 'queued' };
  }

  @Get(':jobId')
  async get(
    @CurrentUser() user: AuthenticatedUser,
    @Param('jobId', jobIdPipe) jobId: string,
  ): Promise<RecognitionJobResponse> {
    return toJobResponse(await this.recognition.getJob(user.venueId, jobId));
  }

  @Post(':jobId/items/:itemId/review')
  @HttpCode(HttpStatus.OK)
  async review(
    @CurrentUser() user: AuthenticatedUser,
    @Param('jobId', jobIdPipe) jobId: string,
    @Param('itemId', itemIdPipe) itemId: string,
    @Body() body: ReviewRequest,
  ): Promise<RecognitionItemResponse> {
    return toItemResponse(await this.recognition.reviewItem(user.userId, user.venueId, jobId, itemId, body));
  }
}
