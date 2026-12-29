import { Body, Controller, HttpCode, HttpStatus, Post } from '@nestjs/common';
import type { AuthenticatedUser } from '../auth/access-policy';
import { CurrentUser, Roles } from '../auth/access-policy';
import { OrderPreview, RedeemRequest, Redemption, RedemptionLookupRequest } from './redemption.dto';
import { RedemptionService } from './redemption.service';
import { ApiError } from '../common/api-error';

/** FR-8.19: `handed_over_at` comes only with `offline: true`, and an offline action names its order and time. */
function offlineHandOver(body: RedeemRequest): Date | null {
  const fields: { field: string; issue: string }[] = [];
  if (body.offline === true) {
    if (body.handed_over_at === undefined) fields.push({ field: 'handed_over_at', issue: 'is required with offline: true' });
    if (body.order_id === undefined) fields.push({ field: 'order_id', issue: 'is required with offline: true' });
  } else if (body.handed_over_at !== undefined) {
    fields.push({ field: 'handed_over_at', issue: 'is allowed only with offline: true' });
  }
  if (fields.length > 0) throw ApiError.validation(fields);
  return body.handed_over_at === undefined ? null : new Date(body.handed_over_at);
}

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
      handedOverAt: offlineHandOver(body),
    });
  }

  @Post('lookup')
  @HttpCode(HttpStatus.OK)
  lookup(@CurrentUser() user: AuthenticatedUser, @Body() body: RedemptionLookupRequest): Promise<OrderPreview> {
    return this.redemption.lookup(user, body);
  }
}
