import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  StreamableFile,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { AuthenticatedUser } from '../../auth/access-policy';
import { CurrentUser, Roles } from '../../auth/access-policy';
import { ApiError } from '../../common/api-error';
import { uploadErrorInterceptor } from '../../storage/upload-error.interceptor';
import { LotsService } from '../lots.service';
import { toVenueLotResponse } from '../lots.dto';
import type { VenueLotWithSurprise } from './surprise-response';
import { SURPRISE_PHOTO_MAX_BYTES, SurprisePhotoService } from './surprise-photo.service';
import { SurpriseQuoteRequest, SurpriseQuoteResponse } from './surprise.dto';
import { SurpriseService } from './surprise.service';

const uuid = (field: string): ParseUUIDPipe =>
  new ParseUUIDPipe({ exceptionFactory: () => ApiError.validation([{ field, issue: 'must be a UUID' }]) });

/** Surprise-only routes under the venue lots path (`x-required-roles: [admin, cashier]`). */
@Controller('v1/venue/lots')
@Roles('admin', 'cashier')
export class VenueSurpriseController {
  constructor(
    private readonly surprises: SurpriseService,
    private readonly photos: SurprisePhotoService,
    private readonly lots: LotsService,
  ) {}

  @Post('surprise-quote')
  @HttpCode(HttpStatus.OK)
  async quote(@CurrentUser() user: AuthenticatedUser, @Body() body: SurpriseQuoteRequest): Promise<SurpriseQuoteResponse> {
    return this.surprises.quote(user.userId, user.venueId, body.menu_item_ids, user.role);
  }

  /** Sets or replaces the pack photo; there is no route to remove it (PRD 4.14.4). */
  @Put(':lotId/photo')
  @UseInterceptors(
    uploadErrorInterceptor(SURPRISE_PHOTO_MAX_BYTES),
    FileInterceptor('image', { limits: { fileSize: SURPRISE_PHOTO_MAX_BYTES, files: 1, fields: 0, parts: 2 } }),
  )
  async setPhoto(
    @CurrentUser() user: AuthenticatedUser,
    @Param('lotId', uuid('lotId')) lotId: string,
    @UploadedFile() file: { buffer: Buffer } | undefined,
  ): Promise<VenueLotWithSurprise> {
    await this.photos.setPhoto(user.userId, user.venueId, lotId, file?.buffer);
    return this.surprises.decorateVenueOne(toVenueLotResponse(await this.lots.get(user.userId, user.venueId, lotId), user.role));
  }

  @Get(':lotId/photo')
  @Header('Cache-Control', 'private, max-age=86400')
  @Header('X-Content-Type-Options', 'nosniff')
  async getPhoto(
    @CurrentUser() user: AuthenticatedUser,
    @Param('lotId', uuid('lotId')) lotId: string,
    @Query('v', uuid('v')) version: string,
  ): Promise<StreamableFile> {
    return new StreamableFile(await this.photos.getPhoto(user.venueId, lotId, version), { type: 'image/jpeg' });
  }
}
