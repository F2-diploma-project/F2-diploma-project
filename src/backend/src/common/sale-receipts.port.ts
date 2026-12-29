import type { PoolClient } from 'pg';

/**
 * The entry points through which the orders module tells the fiscal module about sales (architecture review D2).
 * The orders module injects them as optional: without the fiscal module nothing is written and nothing breaks
 * (FR-FIS-18), and the fiscal module never imports the orders module.
 */
export const SALE_RECEIPTS_WRITER = Symbol('SALE_RECEIPTS_WRITER');

/** A confirmed order as the fiscal module needs it for the receipt line. */
export interface ConfirmedSale {
  orderId: string;
  venueId: string;
  lotId: string;
  lotName: string;
  quantity: number;
  unitPriceMinor: number;
}

export interface SaleReceiptsWriter {
  /** In the transaction that confirms the order: records a pending sale receipt if the venue issues receipts. */
  onConfirmed(client: PoolClient, sale: ConfirmedSale): Promise<void>;
  /**
   * In the refund transaction, after the order row is locked and marked refunded (D5): cancels a sale receipt that
   * never reached the tax service, puts one that may have into check mode, or records the refund receipt.
   */
  onRefunded(client: PoolClient, refund: { orderId: string; venueId: string }): Promise<void>;
  /** After the commit: hands the order's waiting receipts to the queue. Never throws (a missed job is swept later). */
  afterCommit(orderId: string): Promise<void>;
}

/** Reads receipt states for the admin's order details and journal (UC-5); absent when the fiscal module is removed. */
export const SALE_RECEIPTS_READER = Symbol('SALE_RECEIPTS_READER');

/** A receipt as staff see it: `sending` reads as pending; a cancelled one is not shown at all. */
export interface SaleReceiptView {
  status: 'pending' | 'issued' | 'failed';
  fiscal_number: string | null;
  /** Built on the server from the receipt id (FR-FIS-23); the provider's own link is never passed on. */
  receipt_url: string | null;
  issued_at: string | null;
  error_code: string | null;
}

export interface OrderReceiptView extends SaleReceiptView {
  refund: SaleReceiptView | null;
}

export interface SaleReceiptsReader {
  /** The sale receipt (with its refund receipt) of each order of the venue; an order without one maps to null. */
  findForOrders(venueId: string, orderIds: readonly string[]): Promise<Map<string, OrderReceiptView | null>>;
}
