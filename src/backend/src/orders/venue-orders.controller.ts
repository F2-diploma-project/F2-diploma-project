import { Controller, Get, HttpCode, HttpStatus, Param, Post } from '@nestjs/common';
import type { AuthenticatedUser } from '../auth/access-policy';
import { CurrentUser, Roles } from '../auth/access-policy';
import { orderIdPipe } from '../common/order-id.pipe';
import { VenueOrder, VenueOrderList } from './orders.dto';
import { OrdersService } from './orders.service';

/** Orders as the venue's staff sees them: the "Очікують видачі" list (also polled for new orders) and details. */
@Controller('v1/venue/orders')
@Roles('admin', 'cashier')
export class VenueOrdersController {
  constructor(private readonly orders: OrdersService) {}

  @Get()
  list(@CurrentUser() user: AuthenticatedUser): Promise<VenueOrderList> {
    return this.orders.listForVenue(user.venueId, user.role);
  }

  @Get(':orderId')
  get(@CurrentUser() user: AuthenticatedUser, @Param('orderId', orderIdPipe) orderId: string): Promise<VenueOrder> {
    return this.orders.getForVenue(user.venueId, orderId, user.role);
  }

  /** «Оформити повернення»: the admin only (UC-7). */
  @Post(':orderId/refund')
  @Roles('admin')
  @HttpCode(HttpStatus.OK)
  refund(@CurrentUser() user: AuthenticatedUser, @Param('orderId', orderIdPipe) orderId: string): Promise<VenueOrder> {
    return this.orders.refund(user.venueId, orderId, user.userId);
  }
}
