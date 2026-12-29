import { IsBoolean, IsISO8601, IsOptional, IsString, IsUUID, Matches } from 'class-validator';
import { IsDateTimeWithZone } from '../lots/lots.dto';

export const QR_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;
export const CONFIRMATION_CODE_PATTERN = /^[A-Z0-9]{3}-[A-Z0-9]{3}$/;

/** `RedemptionLookupRequest`: exactly one of `token` and `confirmation_code` (checked by the service). */
export class RedemptionLookupRequest {
  @IsOptional()
  @IsString()
  @Matches(QR_TOKEN_PATTERN, { message: 'token must be 43 base64url characters' })
  token?: string;

  @IsOptional()
  @IsString()
  @Matches(CONFIRMATION_CODE_PATTERN, { message: 'confirmation_code must look like K7Q-4M2' })
  confirmation_code?: string;
}

/** The order reference itself, as a plain object (a request body, or its part without `allow_late`). */
export type LookupRef = Pick<RedemptionLookupRequest, 'token' | 'confirmation_code'>;

/** `RedeemRequest`. */
export class RedeemRequest extends RedemptionLookupRequest {
  @IsOptional()
  @IsBoolean()
  allow_late?: boolean;

  /** The staff app's key of this give-out (PRD 8, FR-8.17): a resent action is answered once, not twice. */
  @IsOptional()
  @IsUUID()
  client_action_id?: string;

  /** The order the cashier saw on the screen: a code or token of another order gives nothing out (FR-8.18). */
  @IsOptional()
  @IsUUID()
  order_id?: string;

  /** The give-out was recorded on the phone without a connection and is sent now (FR-8.19). */
  @IsOptional()
  @IsBoolean()
  offline?: boolean;

  /** When the order was handed over on the phone; only with `offline: true`. */
  @IsOptional()
  @IsISO8601({ strict: true })
  @IsDateTimeWithZone()
  handed_over_at?: string;
}

/** What a give-out carries besides the order reference. */
export interface RedeemOptions {
  allowLate: boolean;
  clientActionId: string | null;
  orderId: string | null;
  /** Hand-over time of an offline action (null online). */
  handedOverAt: Date | null;
}

export interface OrderPreview {
  order_id: string;
  confirmation_code: string;
  lot_name: string;
  photo_url: string | null;
  /** A surprise is given out as «Сюрприз» and its category only, never its contents (PRD 4.13.2). */
  is_surprise: boolean;
  surprise_hint: string | null;
  quantity: number;
  unit_price_minor: number;
  total_minor: number;
  currency: string;
  pickup_from: string;
  pickup_to: string;
  status: 'awaiting_pickup' | 'picked_up' | 'refunded';
  redeemed_at: string | null;
}

export interface Redemption {
  order_id: string;
  confirmation_code: string;
  lot_name: string;
  quantity: number;
  redeemed_at: string;
  late: boolean;
}
