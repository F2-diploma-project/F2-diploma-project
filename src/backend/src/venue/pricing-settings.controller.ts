import { Body, Controller, Get, Patch } from '@nestjs/common';
import type { AuthenticatedUser } from '../auth/access-policy';
import { CurrentUser, Roles } from '../auth/access-policy';
import { PricingSettingsResponse, toPricingSettingsResponse, UpdatePricingSettingsRequest } from './pricing-settings.dto';
import { PricingSettingsService } from './pricing-settings.service';

/** «Ціни лотів» (`x-required-roles: [admin]`, PRD 4.12). */
@Controller('v1/venue/pricing-settings')
@Roles('admin')
export class PricingSettingsController {
  constructor(private readonly settings: PricingSettingsService) {}

  @Get()
  async get(@CurrentUser() user: AuthenticatedUser): Promise<PricingSettingsResponse> {
    return toPricingSettingsResponse(await this.settings.get(user.venueId));
  }

  @Patch()
  async update(
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: UpdatePricingSettingsRequest,
  ): Promise<PricingSettingsResponse> {
    return toPricingSettingsResponse(await this.settings.update(user.userId, user.venueId, body));
  }
}
