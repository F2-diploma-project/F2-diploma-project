import { Body, Controller, Get, Header, HttpStatus, Param, ParseUUIDPipe, Post, Res } from '@nestjs/common';
import { ApiKeyAuth } from '../auth/access-policy';
import { ApiError } from '../common/api-error';
import type { HttpResponse } from '../common/http-types';
import { OrderConfirmation, OrderConfirmationRequest, OrderQr } from './orders.dto';
import { OrdersService } from './orders.service';

export const orderIdPipe = new ParseUUIDPipe({
  exceptionFactory: () => ApiError.validation([{ field: 'orderId', issue: 'must be a UUID' }]),
});

/** Purchases and QR codes for the B2C module (contracts/b2c-contract.yaml), authenticated by `X-API-Key`. */
@Controller('v1/orders')
@ApiKeyAuth()
export class B2cOrdersController {
  constructor(private readonly orders: OrdersService) {}

  /** 201 for a new purchase, 200 for a repeat of the same order_id. */
  @Post()
  async confirm(
    @Body() body: OrderConfirmationRequest,
    @Res({ passthrough: true }) response: HttpResponse,
  ): Promise<OrderConfirmation> {
    const result = await this.orders.confirm(body);
    response.status(result.created ? HttpStatus.CREATED : HttpStatus.OK);
    return result.confirmation;
  }

  /** The QR code is a redemption secret: no cache may keep it. */
  @Get(':orderId/qr')
  @Header('Cache-Control', 'no-store')
  getQr(@Param('orderId', orderIdPipe) orderId: string): Promise<OrderQr> {
    return this.orders.getQr(orderId);
  }
}
