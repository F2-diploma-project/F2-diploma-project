import { Inject, Injectable } from '@nestjs/common';
import { Pool } from 'pg';
import type { OrderReceiptView, SaleReceiptsReader, SaleReceiptView } from '../common/sale-receipts.port';
import { PG_POOL } from '../database/database.module';
import { fiscalRepository, type ReceiptStateRow } from './fiscal.repository';
import { FISCAL_SETTINGS, type FiscalSettings } from './fiscal.tokens';

/**
 * The fiscal module's side of SALE_RECEIPTS_READER. The link to a receipt is always built here from our receipt id
 * (FR-FIS-23, D6), for the fake provider too; the provider's tax_url is stored but never passed on.
 */
@Injectable()
export class SaleReceiptsReaderAdapter implements SaleReceiptsReader {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(FISCAL_SETTINGS) private readonly settings: FiscalSettings,
  ) {}

  async findForOrders(venueId: string, orderIds: readonly string[]): Promise<Map<string, OrderReceiptView | null>> {
    const views = new Map<string, OrderReceiptView | null>(orderIds.map((id) => [id, null]));
    if (!this.settings.enabled) return views;
    const rows = await fiscalRepository.receiptsOfOrders(this.pool, venueId, orderIds);
    const refunds = new Map(rows.filter((row) => row.kind === 'refund').map((row) => [row.order_id, row]));
    for (const sale of rows) {
      if (sale.kind !== 'sale' || sale.status === 'cancelled') continue;
      const refund = refunds.get(sale.order_id);
      views.set(sale.order_id, { ...this.view(sale), refund: refund && refund.status !== 'cancelled' ? this.view(refund) : null });
    }
    return views;
  }

  view(row: ReceiptStateRow): SaleReceiptView {
    const issued = row.status === 'issued';
    return {
      status: issued ? 'issued' : row.status === 'failed' ? 'failed' : 'pending',
      fiscal_number: issued ? row.fiscal_code : null,
      receipt_url: issued ? `${this.settings.checkboxApiUrl}/api/v1/receipts/${row.id}/png` : null,
      issued_at: issued ? (row.issued_at?.toISOString() ?? null) : null,
      error_code: row.status === 'failed' ? row.error_code : null,
    };
  }
}
