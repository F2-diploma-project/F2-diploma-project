import { Controller, Get } from '@nestjs/common';
import { Roles } from '../auth/access-policy';
import { PlatformVenueResponse, toPlatformVenueResponse } from './platform.dto';
import { PlatformService } from './platform.service';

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
}
