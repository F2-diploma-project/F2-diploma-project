import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  StreamableFile,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { OperatorUser } from '../auth/access-policy';
import { CurrentOperator, Roles } from '../auth/access-policy';
import { ApiError } from '../common/api-error';
import { MAX_IMAGE_BYTES, UploadErrorInterceptor } from '../storage/upload-error.interceptor';
import { StaffResponse, toStaffResponse } from '../staff/staff.dto';
import {
  ApiKeyResponse,
  CreateApiKeyRequest,
  CreateVenueRequest,
  NewAdminRequest,
  ResetPasswordRequest,
  SetAdminActiveRequest,
  PlatformVenueDetailResponse,
  PlatformVenueResponse,
  toApiKeyResponse,
  toPlatformVenueResponse,
  UpdateVenueRequest,
} from './platform.dto';
import { PlatformService, VenueDetail } from './platform.service';

/** A path id that must be a UUID; anything else is a 400 naming the field. */
function uuidParam(field: string): ParseUUIDPipe {
  return new ParseUUIDPipe({ exceptionFactory: () => ApiError.validation([{ field, issue: 'must be a UUID' }]) });
}

function toDetail(detail: VenueDetail): PlatformVenueDetailResponse {
  return { ...toPlatformVenueResponse(detail.venue), admins: detail.admins.map(toStaffResponse) };
}

/** The platform operator's routes; closed to every venue's staff and to B2C keys. */
@Controller('v1/platform')
@Roles('operator')
export class PlatformController {
  constructor(private readonly platform: PlatformService) {}

  @Get('venues')
  async listVenues(): Promise<{ items: PlatformVenueResponse[] }> {
    const venues = await this.platform.listVenues();
    return { items: venues.map(toPlatformVenueResponse) };
  }

  @Post('venues')
  async createVenue(
    @CurrentOperator() operator: OperatorUser,
    @Body() request: CreateVenueRequest,
  ): Promise<PlatformVenueDetailResponse> {
    return toDetail(await this.platform.createVenue(operator, request));
  }

  @Get('venues/:venueId')
  async getVenue(@Param('venueId', uuidParam('venueId')) venueId: string): Promise<PlatformVenueDetailResponse> {
    return toDetail(await this.platform.getVenue(venueId));
  }

  @Patch('venues/:venueId')
  async updateVenue(
    @CurrentOperator() operator: OperatorUser,
    @Param('venueId', uuidParam('venueId')) venueId: string,
    @Body() request: UpdateVenueRequest,
  ): Promise<PlatformVenueDetailResponse> {
    return toDetail(await this.platform.updateVenue(operator, venueId, request));
  }

  @Put('venues/:venueId/photo')
  @UseInterceptors(
    UploadErrorInterceptor,
    FileInterceptor('image', { limits: { fileSize: MAX_IMAGE_BYTES, files: 1, fields: 0, parts: 2 } }),
  )
  async setVenuePhoto(
    @CurrentOperator() operator: OperatorUser,
    @Param('venueId', uuidParam('venueId')) venueId: string,
    @UploadedFile() file: { buffer: Buffer } | undefined,
  ): Promise<PlatformVenueDetailResponse> {
    return toDetail(await this.platform.setVenuePhoto(operator, venueId, file?.buffer));
  }

  @Get('venues/:venueId/photo')
  @Header('Cache-Control', 'private, max-age=86400')
  async getVenuePhoto(@Param('venueId', uuidParam('venueId')) venueId: string): Promise<StreamableFile> {
    return new StreamableFile(await this.platform.getVenuePhoto(venueId), { type: 'image/jpeg' });
  }

  @Post('venues/:venueId/suspend')
  @HttpCode(HttpStatus.OK)
  async suspendVenue(
    @CurrentOperator() operator: OperatorUser,
    @Param('venueId', uuidParam('venueId')) venueId: string,
  ): Promise<PlatformVenueDetailResponse> {
    return toDetail(await this.platform.setVenueSuspended(operator, venueId, true));
  }

  @Post('venues/:venueId/resume')
  @HttpCode(HttpStatus.OK)
  async resumeVenue(
    @CurrentOperator() operator: OperatorUser,
    @Param('venueId', uuidParam('venueId')) venueId: string,
  ): Promise<PlatformVenueDetailResponse> {
    return toDetail(await this.platform.setVenueSuspended(operator, venueId, false));
  }

  @Post('venues/:venueId/admins')
  async addAdmin(
    @CurrentOperator() operator: OperatorUser,
    @Param('venueId', uuidParam('venueId')) venueId: string,
    @Body() request: NewAdminRequest,
  ): Promise<StaffResponse> {
    return toStaffResponse(await this.platform.addAdmin(operator, venueId, request));
  }

  @Patch('venues/:venueId/admins/:userId')
  async setAdminActive(
    @CurrentOperator() operator: OperatorUser,
    @Param('venueId', uuidParam('venueId')) venueId: string,
    @Param('userId', uuidParam('userId')) userId: string,
    @Body() request: SetAdminActiveRequest,
  ): Promise<StaffResponse> {
    return toStaffResponse(await this.platform.setAdminActive(operator, venueId, userId, request.is_active));
  }

  @Post('venues/:venueId/admins/:userId/password')
  @HttpCode(HttpStatus.NO_CONTENT)
  async resetAdminPassword(
    @CurrentOperator() operator: OperatorUser,
    @Param('venueId', uuidParam('venueId')) venueId: string,
    @Param('userId', uuidParam('userId')) userId: string,
    @Body() request: ResetPasswordRequest,
  ): Promise<void> {
    await this.platform.resetAdminPassword(operator, venueId, userId, request.password);
  }

  @Get('api-keys')
  async listApiKeys(): Promise<{ items: ApiKeyResponse[] }> {
    return { items: (await this.platform.listApiKeys()).map(toApiKeyResponse) };
  }

  @Post('api-keys')
  async createApiKey(
    @CurrentOperator() operator: OperatorUser,
    @Body() request: CreateApiKeyRequest,
  ): Promise<ApiKeyResponse & { key: string }> {
    const created = await this.platform.createApiKey(operator, request.name);
    return { ...toApiKeyResponse(created), key: created.key };
  }

  @Post('api-keys/:keyId/revoke')
  @HttpCode(HttpStatus.OK)
  async revokeApiKey(
    @CurrentOperator() operator: OperatorUser,
    @Param('keyId', uuidParam('keyId')) keyId: string,
  ): Promise<ApiKeyResponse> {
    return toApiKeyResponse(await this.platform.revokeApiKey(operator, keyId));
  }
}
