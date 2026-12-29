import { Controller, HttpCode, HttpStatus, Inject, Logger, Param, Post } from '@nestjs/common';
import { Pool } from 'pg';
import type { AuthenticatedUser } from '../auth/access-policy';
import { CurrentUser, Roles } from '../auth/access-policy';
import { ApiError } from '../common/api-error';
import { orderIdPipe } from '../common/order-id.pipe';
import type { OrderReceiptView } from '../common/sale-receipts.port';
import { PG_POOL } from '../database/database.module';
import { fiscalRepository } from './fiscal.repository';
import { FiscalQueue } from './fiscal.queue';
import { FISCAL_QUEUE, FISCAL_SETTINGS, type FiscalSettings } from './fiscal.tokens';
import { SaleReceiptsReaderAdapter } from './sale-receipts.reader';

/** «Спробувати ще раз» for a receipt that was not issued (UC-6, FR-FIS-12); the admin of the order's venue only. */
@Controller('v1/venue/orders/:orderId/fiscal-receipt')
@Roles('admin')
export class FiscalReceiptsController {
  private readonly logger = new Logger('FiscalReceipts');

  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(FISCAL_SETTINGS) private readonly settings: FiscalSettings,
    @Inject(FISCAL_QUEUE) private readonly queue: FiscalQueue,
    private readonly reader: SaleReceiptsReaderAdapter,
  ) {}

  @Post('retry')
  @HttpCode(HttpStatus.ACCEPTED)
  async retry(@CurrentUser() user: AuthenticatedUser, @Param('orderId', orderIdPipe) orderId: string): Promise<OrderReceiptView> {
    if (!this.settings.enabled) throw ApiError.notFound();
    const ids = await fiscalRepository.retryFailed(this.pool, user.venueId, orderId);
    if (ids.length === 0) {
      if (!(await fiscalRepository.orderOfVenueExists(this.pool, user.venueId, orderId))) throw ApiError.orderNotFound(orderId);
      throw ApiError.fiscalReceiptNotRetryable(orderId);
    }
    for (const id of ids) {
      this.logger.log(JSON.stringify({ event: 'fiscal.receipt_retry', receipt_id: id, user_id: user.userId }));
      await this.queue.enqueue(id).catch(() => {
        this.logger.warn(JSON.stringify({ event: 'fiscal.enqueue_failed', receipt_id: id }));
      });
    }
    const view = (await this.reader.findForOrders(user.venueId, [orderId])).get(orderId);
    if (!view) throw ApiError.orderNotFound(orderId);
    return view;
  }
}
