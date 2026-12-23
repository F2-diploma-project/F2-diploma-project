import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Res,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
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
import { MAX_IMAGE_BYTES, UploadErrorInterceptor } from '../storage/upload-error.interceptor';
import { RecognitionService } from './recognition.service';

export const itemIdPipe = new ParseUUIDPipe({
  exceptionFactory: () => ApiError.validation([{ field: 'itemId', issue: 'must be a UUID' }]),
});

export const jobIdPipe = new ParseUUIDPipe({
  exceptionFactory: () => ApiError.validation([{ field: 'jobId', issue: 'must be a UUID' }]),
});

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
