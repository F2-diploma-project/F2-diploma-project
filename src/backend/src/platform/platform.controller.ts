import { Body, Controller, Get, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import type { OperatorUser } from '../auth/access-policy';
import { CurrentOperator, Roles } from '../auth/access-policy';
import { ApiError } from '../common/api-error';
import { toStaffResponse } from '../staff/staff.dto';
import {
  CreateVenueRequest,
  PlatformVenueDetailResponse,
  PlatformVenueResponse,
  toPlatformVenueResponse,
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
}
