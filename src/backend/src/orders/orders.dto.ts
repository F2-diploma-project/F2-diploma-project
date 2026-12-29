import type { OrderReceiptView, SaleReceiptView } from '../common/sale-receipts.port';
import { IsInt, IsString, IsUUID, Matches, Max, Min } from 'class-validator';
import { staffLotPhotoUrl } from '../lots/lot-photo-url';
import { IsDateTimeWithZone, PRICE_MAX, QUANTITY_MAX } from '../lots/lots.dto';
import type { LotResponse } from '../lots/lots.dto';
import type { VenueOrderRecord } from './orders.repository';
import { offlineCheck, type OfflineCheck } from './order-secrets';

/** `OrderConfirmationRequest` of contracts/b2c-contract.yaml. */
export class OrderConfirmationRequest {
  @IsUUID()
  order_id!: string;

  @IsUUID()
  lot_id!: string;

  @IsInt()
  @Min(1)
  @Max(QUANTITY_MAX)
  quantity!: number;

  @IsInt()
  @Min(0)
  @Max(PRICE_MAX)
  unit_price_minor!: number;

  /** Any ISO 4217 code passes validation; one other than the lot's currency is 422 CURRENCY_MISMATCH. */
  @IsString()
  @Matches(/^[A-Z]{3}$/, { message: 'currency must be an ISO 4217 code' })
  currency!: string;

  @IsString()
  @IsDateTimeWithZone()
  purchased_at!: string;
}

export interface OrderConfirmation {
  order_id: string;
  lot_id: string;
  quantity: number;
  status: 'confirmed';
  confirmation_code: string;
  remaining_quantity: number;
  qr_path: string;
}

/** A receipt as the buyer sees it (b2c-contract `FiscalReceipt`): no error codes, a failed one is still being made. */
export interface BuyerReceiptState {
  status: 'pending' | 'issued';
  fiscal_number: string | null;
  receipt_url: string | null;
  issued_at: string | null;
}

export interface BuyerReceipt extends BuyerReceiptState {
  refund: BuyerReceiptState | null;
}

function toBuyerState(view: SaleReceiptView): BuyerReceiptState {
  return { status: view.status === 'issued' ? 'issued' : 'pending', fiscal_number: view.fiscal_number, receipt_url: view.receipt_url, issued_at: view.issued_at };
}

export function toBuyerReceipt(view: OrderReceiptView | null | undefined): BuyerReceipt | null {
  return view ? { ...toBuyerState(view), refund: view.refund ? toBuyerState(view.refund) : null } : null;
}

export interface OrderQr {
  order_id: string;
  confirmation_code: string;
  status: 'awaiting_pickup' | 'picked_up' | 'refunded';
  /** Null when the venue issues no receipts (or the fiscal module is off). */
  fiscal_receipt: BuyerReceipt | null;
  qr_image: { mime_type: 'image/png'; data_base64: string };
  pickup_from: string;
  pickup_to: string;
  venue: LotResponse['venue'];
}

/** `VenueOrder` of docs/api/openapi.yaml: an order for the staff list and details — never the code or the token. */
export interface VenueOrder {
  order_id: string;
  lot_name: string;
  photo_url: string | null;
  quantity: number;
  unit_price_minor: number;
  total_minor: number;
  currency: string;
  pickup_from: string;
  pickup_to: string;
  purchased_at: string;
  status: 'awaiting_pickup' | 'picked_up' | 'refunded';
  redeemed_at: string | null;
  refunded_at: string | null;
  today: boolean;
  expired: boolean;
  /** PRD 8: fingerprints for the staff app without a connection; only for today's orders awaiting pickup. */
  offline_check: OfflineCheck | null;
  /** Admin only: the fiscal receipt (PRD 6, UC-5); the key is absent for the cashier. */
  fiscal_receipt?: OrderReceiptView | null;
}

export interface VenueOrderList {
  orders: VenueOrder[];
}

export function toVenueOrder(order: VenueOrderRecord): VenueOrder {
  return {
    order_id: order.orderId,
    lot_name: order.lotName,
    // Staff address of a surprise pack photo (R10); plain lots have none.
    photo_url: staffLotPhotoUrl(order.lotId, order.photoKey),
    quantity: order.quantity,
    unit_price_minor: order.unitPriceMinor,
    total_minor: order.unitPriceMinor * order.quantity,
    currency: order.currency,
    pickup_from: order.pickupFrom.toISOString(),
    pickup_to: order.pickupTo.toISOString(),
    purchased_at: order.purchasedAt.toISOString(),
    status: order.status === 'refunded' ? 'refunded' : order.status === 'redeemed' ? 'picked_up' : 'awaiting_pickup',
    redeemed_at: order.redeemedAt?.toISOString() ?? null,
    refunded_at: order.refundedAt?.toISOString() ?? null,
    today: order.today,
    expired: order.expired,
    offline_check:
      order.secrets && order.secrets.tokenHash && order.today && order.status === 'confirmed'
        ? offlineCheck(order.orderId, order.secrets.confirmationCode, order.secrets.tokenHash)
        : null,
  };
}
