import { Body, Controller, Get, Put } from '@nestjs/common';
import type { AuthenticatedUser } from '../auth/access-policy';
import { CurrentUser, Roles } from '../auth/access-policy';
import { ClosingDiscountResponse, PutClosingDiscountRequest, toClosingDiscountResponse } from './closing-discount.dto';
import { ClosingDiscountService } from './closing-discount.service';

/** «Знижка до закриття» (`x-required-roles: [admin]`, PRD 6). */
@Controller('v1/venue/closing-discount')
@Roles('admin')
export class ClosingDiscountController {
  constructor(private readonly settings: ClosingDiscountService) {}

  @Get()
  async get(@CurrentUser() user: AuthenticatedUser): Promise<ClosingDiscountResponse> {
    return toClosingDiscountResponse(await this.settings.get(user.venueId));
  }

  @Put()
  async put(@CurrentUser() user: AuthenticatedUser, @Body() body: PutClosingDiscountRequest): Promise<ClosingDiscountResponse> {
    return toClosingDiscountResponse(await this.settings.replace(user.userId, user.venueId, body));
  }
}
