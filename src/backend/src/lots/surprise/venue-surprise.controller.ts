import { Body, Controller, HttpCode, HttpStatus, Post } from '@nestjs/common';
import type { AuthenticatedUser } from '../../auth/access-policy';
import { CurrentUser, Roles } from '../../auth/access-policy';
import { SurpriseQuoteRequest, SurpriseQuoteResponse } from './surprise.dto';
import { SurpriseService } from './surprise.service';

/** Surprise-only routes under the venue lots path (`x-required-roles: [admin, cashier]`). */
@Controller('v1/venue/lots')
@Roles('admin', 'cashier')
export class VenueSurpriseController {
  constructor(private readonly surprises: SurpriseService) {}

  @Post('surprise-quote')
  @HttpCode(HttpStatus.OK)
  async quote(@CurrentUser() user: AuthenticatedUser, @Body() body: SurpriseQuoteRequest): Promise<SurpriseQuoteResponse> {
    return this.surprises.quote(user.userId, user.venueId, body.menu_item_ids);
  }
}
