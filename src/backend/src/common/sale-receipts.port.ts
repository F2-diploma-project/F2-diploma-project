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
  /** After the commit: hands the order's waiting receipts to the queue. Never throws (a missed job is swept later). */
  afterCommit(orderId: string): Promise<void>;
}
