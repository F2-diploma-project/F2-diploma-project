import { Body, Controller, Get, Header, HttpStatus, Param, Post, Res } from '@nestjs/common';
import { ApiKeyAuth, CurrentApiClient } from '../auth/access-policy';
import type { ApiClient } from '../auth/api-keys';
import type { HttpResponse } from '../common/http-types';
import { orderIdPipe } from '../common/order-id.pipe';
import { OrderConfirmation, OrderConfirmationRequest, OrderQr } from './orders.dto';
import { OrdersService } from './orders.service';


/** Purchases and QR codes for the B2C module (contracts/b2c-contract.yaml), authenticated by `X-API-Key`. */
@Controller('v1/orders')
@ApiKeyAuth()
export class B2cOrdersController {
  constructor(private readonly orders: OrdersService) {}

  /** 201 for a new purchase, 200 for a repeat of the same order_id. */
  @Post()
  async confirm(
    @CurrentApiClient() client: ApiClient,
    @Body() body: OrderConfirmationRequest,
    @Res({ passthrough: true }) response: HttpResponse,
  ): Promise<OrderConfirmation> {
    const result = await this.orders.confirm(body, client.keyId);
    response.status(result.created ? HttpStatus.CREATED : HttpStatus.OK);
    return result.confirmation;
  }

  /** The QR code is a redemption secret: no cache may keep it. */
  @Get(':orderId/qr')
  @Header('Cache-Control', 'no-store')
  getQr(@CurrentApiClient() client: ApiClient, @Param('orderId', orderIdPipe) orderId: string): Promise<OrderQr> {
    return this.orders.getQr(orderId, client.keyId);
  }
}
