import type { AllergenCode, SurpriseQuote } from './types';

/** Типова знижка закладу (як типове значення «Ціни лотів» на сервері, PRD 4.12). */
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
  /** Собівартість; `null` чи немає — позиція не додає нічого до порога. */
  cost_price_minor?: number | null;
}

/**
 * Підказка системи, як її рахує сервер (`POST /v1/venue/lots/surprise-quote`): вартість — сума цін позицій,
 * ціна — вартість мінус знижка, вниз до цілих гривень, але не нижче порога «Не в збиток» пакунка (сума порогів
 * позицій із відомою собівартістю, вгору до гривні); немає, якщо так виходить менше 1 ₴ або не дешевше.
 * Заглушка застосунку відповідає саме так, щоб екрани поводилися як із бекендом.
 */
export function surpriseQuote(items: readonly QuoteItem[], discountPercent = DEFAULT_SURPRISE_DISCOUNT, minMarkupPercent = 0): SurpriseQuote {
  const value = items.reduce((sum, item) => sum + item.base_price_minor, 0);
  const costs = items.map((item) => item.cost_price_minor).filter((cost): cost is number => cost != null);
  const floor = costs.length === 0 ? null : costs.reduce((sum, cost) => sum + Math.ceil((cost * (100 + minMarkupPercent)) / 100), 0);
  const discounted = Math.floor((value * (100 - discountPercent)) / 10_000) * 100;
  const price = floor !== null && discounted < floor ? Math.ceil(floor / 100) * 100 : discounted;
  return {
    estimated_value_minor: value,
    suggested_price_minor: price < PRICE_MIN || price >= value ? null : price,
    discount_percent: discountPercent,
    allergens: [...new Set(items.flatMap((item) => item.allergens))],
    menu_items_without_allergens: items.filter((item) => item.allergens.length === 0).map((item) => item.id),
    price_floor_minor: floor,
  };
}
