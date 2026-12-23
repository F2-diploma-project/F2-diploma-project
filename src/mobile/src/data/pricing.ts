/** «Ціни лотів» — `GET/PATCH /v1/venue/pricing-settings` (`docs/api/openapi.yaml`, PRD 4.12–4.13). Лише адміністратор. */

/** Налаштування цін лотів закладу (`PricingSettings`). */
export interface PricingSettings {
  /** Знижка закладу для лотів, % (10–90): діє, якщо в позиції меню не задано свою знижку. */
  lot_discount_percent: number;
  /** Мінімальна націнка над собівартістю, % (0–100) — поріг «Не в збиток». */
  min_markup_percent: number;
}

export type PricingSettingsPatch = Partial<PricingSettings>;

/** Типові значення, поки адміністратор нічого не змінював. */
export const PRICING_DEFAULTS: PricingSettings = { lot_discount_percent: 50, min_markup_percent: 0 };

export const LOT_DISCOUNT_MIN = 10;
export const LOT_DISCOUNT_MAX = 90;
export const MARKUP_MIN = 0;
export const MARKUP_MAX = 100;

export const DISCOUNT_RANGE_TEXT = `Від ${LOT_DISCOUNT_MIN} до ${LOT_DISCOUNT_MAX}`;
export const MARKUP_RANGE_TEXT = `Від ${MARKUP_MIN} до ${MARKUP_MAX}`;

/** `VALIDATION` — 400, сервер не прийняв значення; `FORBIDDEN` — 403, не адміністратор; `NETWORK` — немає зв'язку чи збій сервера. */
export type PricingErrorCode = 'VALIDATION' | 'FORBIDDEN' | 'NETWORK';

export class PricingError extends Error {
  constructor(public readonly code: PricingErrorCode) {
    super(code);
  }
}

export interface PricingService {
  get(): Promise<PricingSettings>;
  update(patch: PricingSettingsPatch): Promise<PricingSettings>;
}

const inRange = (v: number, min: number, max: number) => Number.isInteger(v) && v >= min && v <= max;

/** Знижка позиції чи закладу — ціле число 10–90. */
export const isValidDiscount = (v: number) => inRange(v, LOT_DISCOUNT_MIN, LOT_DISCOUNT_MAX);

/** Перевірка меж (як на сервері): текст помилки для кожного поля або `null`. */
export function validatePricing(s: PricingSettings): { lot_discount_percent: string | null; min_markup_percent: string | null } {
  return {
    lot_discount_percent: isValidDiscount(s.lot_discount_percent) ? null : DISCOUNT_RANGE_TEXT,
    min_markup_percent: inRange(s.min_markup_percent, MARKUP_MIN, MARKUP_MAX) ? null : MARKUP_RANGE_TEXT,
  };
}

/** Ціле число з поля відсотків: «40» → 40; порожньо чи не число → NaN (поза межами для `validatePricing`). */
export function parsePercent(v: string): number {
  const s = v.trim();
  return /^\d{1,3}$/.test(s) ? Number(s) : Number.NaN;
}
