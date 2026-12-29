import { Body, Controller, HttpCode, HttpStatus, Post } from '@nestjs/common';
import type { AuthenticatedUser } from '../auth/access-policy';
import { CurrentUser, Roles } from '../auth/access-policy';
import { OrderPreview, RedeemRequest, Redemption, RedemptionLookupRequest } from './redemption.dto';
import { RedemptionService } from './redemption.service';

/** Giving out orders in the staff app; the token travels in the body, never in the URL. */
@Controller('v1/venue/redemptions')
@Roles('admin', 'cashier')
export class RedemptionController {
  constructor(private readonly redemption: RedemptionService) {}

  @Post()
  @HttpCode(HttpStatus.OK)
  redeem(@CurrentUser() user: AuthenticatedUser, @Body() body: RedeemRequest): Promise<Redemption> {
    // Fields are passed one by one, so a new body field never slips into the order reference.
    const ref = { token: body.token, confirmation_code: body.confirmation_code };
    return this.redemption.redeem(user, ref, {
      allowLate: body.allow_late ?? false,
      clientActionId: body.client_action_id ?? null,
      orderId: body.order_id ?? null,
    });
  }

  @Post('lookup')
  @HttpCode(HttpStatus.OK)
  lookup(@CurrentUser() user: AuthenticatedUser, @Body() body: RedemptionLookupRequest): Promise<OrderPreview> {
    return this.redemption.lookup(user, body);
  }
}
