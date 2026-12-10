import { IsInt, IsString, IsUUID, Matches, Max, Min } from 'class-validator';
import { IsDateTimeWithZone, PRICE_MAX, QUANTITY_MAX } from '../lots/lots.dto';
import type { LotResponse } from '../lots/lots.dto';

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

export interface OrderQr {
  order_id: string;
  confirmation_code: string;
  status: 'awaiting_pickup' | 'picked_up';
  qr_image: { mime_type: 'image/png'; data_base64: string };
  pickup_from: string;
  pickup_to: string;
  venue: LotResponse['venue'];
}
