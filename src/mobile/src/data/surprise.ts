import type { AllergenCode, SurpriseQuote } from './types';

/** Знижка закладу, з якої система пропонує ціну, поки немає налаштування закладу (PRD 4.12.2). */
export const DEFAULT_SURPRISE_DISCOUNT = 50;
/**
 * Назва поруч із міткою «Сюрприз» (рішення Марії, 2026-12-22): мітка вже каже «Сюрприз», тож у назві лише категорія.
 * Покупець, у якого мітки немає, бачить повну назву «Сюрприз · <категорія>».
 */
export function nameBesideSurpriseTag(name: string): string {
  const prefix = 'Сюрприз · ';
  return name.startsWith(prefix) && name.length > prefix.length ? name.slice(prefix.length) : name;
}

/** Найменша ціна пакунка — 1 ₴ (PRD 4.13.8). */
const PRICE_MIN = 100;

/** Те, що форма знає про позицію меню, щоб порахувати підказку. */
export interface QuoteItem {
  id: string;
  base_price_minor: number;
  allergens: readonly AllergenCode[];
}

/**
 * Підказка системи, як її рахує сервер (`POST /v1/venue/lots/surprise-quote`): вартість — сума цін позицій,
 * ціна — вартість мінус знижка, вниз до цілих гривень; немає, якщо так виходить менше 1 ₴ або не дешевше.
 * Заглушка застосунку відповідає саме так, щоб екрани поводилися як із бекендом.
 */
export function surpriseQuote(items: readonly QuoteItem[], discountPercent = DEFAULT_SURPRISE_DISCOUNT): SurpriseQuote {
  const value = items.reduce((sum, item) => sum + item.base_price_minor, 0);
  const price = Math.floor((value * (100 - discountPercent)) / 10_000) * 100;
  return {
    estimated_value_minor: value,
    suggested_price_minor: price < PRICE_MIN || price >= value ? null : price,
    discount_percent: discountPercent,
    allergens: [...new Set(items.flatMap((item) => item.allergens))],
    menu_items_without_allergens: items.filter((item) => item.allergens.length === 0).map((item) => item.id),
  };
}
