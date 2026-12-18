import { Body, Controller, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import type { OperatorUser } from '../auth/access-policy';
import { CurrentOperator, Roles } from '../auth/access-policy';
import { ApiError } from '../common/api-error';
import { StaffResponse, toStaffResponse } from '../staff/staff.dto';
import {
  ApiKeyResponse,
  CreateApiKeyRequest,
  CreateVenueRequest,
  NewAdminRequest,
  ResetPasswordRequest,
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
