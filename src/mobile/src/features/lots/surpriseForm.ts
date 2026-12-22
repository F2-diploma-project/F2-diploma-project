import { ALLERGEN_LABEL, toMinor } from '../../data/format';
import type { AllergenCode, SurpriseCreate } from '../../data/types';

export { DEFAULT_SURPRISE_DISCOUNT, surpriseQuote, type QuoteItem } from '../../data/surprise';

/** Найменша ціна пакунка — 1 ₴ (PRD 4.13.8). */
const PRICE_MIN = 100;

/** «Може містити»: підписи алергенів українською, у порядку, як їх повернув сервер. */
export function mayContain(allergens: readonly AllergenCode[]): string[] {
  return allergens.map((code) => ALLERGEN_LABEL[code]);
}

/** Поля майстра, як їх ввів заклад (гроші — текстом, як у полі). */
export interface SurpriseFields {
  hint: string;
  menuItemIds: string[];
  value: string;
  price: string;
  quantity: string;
}

export type SurpriseFieldErrors = Partial<Record<keyof SurpriseFields, string>>;

export type SurpriseValidation =
  | { ok: true; input: Required<Pick<SurpriseCreate, 'surprise_hint' | 'menu_item_ids' | 'estimated_value_minor' | 'base_price_minor' | 'quantity'>> }
  | { ok: false; errors: SurpriseFieldErrors };

/**
 * Правила полів (PRD 4.13.8). Помилки — повними реченнями: що не так і що зробити (правило «Тексти інтерфейсу»).
 * Тексти помилок — на погодження Марії разом з макетом.
 */
export function validateSurprise(fields: SurpriseFields): SurpriseValidation {
  const errors: SurpriseFieldErrors = {};
  const hint = fields.hint.trim();
  if (!hint) errors.hint = 'Вкажіть категорію, наприклад «Випічка».';
  if (fields.menuItemIds.length === 0) errors.menuItemIds = 'Позначте хоча б одну позицію меню.';

  const value = toMinor(fields.value);
  const price = toMinor(fields.price);
  if (value === null || value < 1) errors.value = 'Вкажіть вартість числом, наприклад 200 або 199,50.';
  if (price === null) errors.price = 'Вкажіть ціну числом, наприклад 100 або 99,50.';
  else if (price < PRICE_MIN) errors.price = 'Ціна пакунка — щонайменше 1 ₴.';
  else if (value !== null && price >= value) errors.price = 'Ціна має бути меншою за орієнтовну вартість, інакше покупець нічого не заощадить.';

  const quantity = /^\d+$/.test(fields.quantity.trim()) ? Number(fields.quantity.trim()) : 0;
  if (quantity < 1) errors.quantity = 'Вкажіть кількість пакунків — щонайменше 1.';

  if (Object.keys(errors).length > 0 || value === null || price === null) return { ok: false, errors };
  return { ok: true, input: { surprise_hint: hint, menu_item_ids: fields.menuItemIds, estimated_value_minor: value, base_price_minor: price, quantity } };
}
