import { IsInt, Max, Min } from 'class-validator';
import { IsOptionalNotNull } from '../lots/lots.dto';
import type { PricingSettings } from './pricing-settings.repository';

export const LOT_DISCOUNT_MIN = 10;
export const LOT_DISCOUNT_MAX = 90;
export const MIN_MARKUP_MIN = 0;
export const MIN_MARKUP_MAX = 100;

/** «Ціни лотів» (PRD 4.12): only the fields to change; null is not a value (both columns are NOT NULL). */
export class UpdatePricingSettingsRequest {
  @IsOptionalNotNull()
  @IsInt()
  @Min(LOT_DISCOUNT_MIN)
  @Max(LOT_DISCOUNT_MAX)
  lot_discount_percent?: number;

  @IsOptionalNotNull()
  @IsInt()
  @Min(MIN_MARKUP_MIN)
  @Max(MIN_MARKUP_MAX)
  min_markup_percent?: number;
}

/** `PricingSettings` schema of docs/api/openapi.yaml. */
export interface PricingSettingsResponse {
  lot_discount_percent: number;
  min_markup_percent: number;
}

export function toPricingSettingsResponse(settings: PricingSettings): PricingSettingsResponse {
  return { lot_discount_percent: settings.lotDiscountPercent, min_markup_percent: settings.minMarkupPercent };
}
