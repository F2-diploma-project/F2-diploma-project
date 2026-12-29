import type { PhotoSource, StaffLot } from './types';

const UAH = ' ₴';

/** «95» або «95,50» → копійки; null — не число або більше двох знаків після коми. */
export function toMinor(price: string): number | null {
  const normalized = price.trim().replace(',', '.');
  if (!/^\d+(\.\d{1,2})?$/.test(normalized)) return null;
  return Math.round(Number(normalized) * 100);
}

/** Ціна — один формат у всьому застосунку, завжди з копійками: 4500 → «45,00 ₴» (П23 експертної оцінки, правило «47,50 ₴»). */
export function formatPrice(minor: number): string {
  return formatMoney(minor);
}

/** Гроші в обліку (журнал, звіт): завжди з копійками — 33300 → «333,00 ₴». */
export function formatMoney(minor: number): string {
  const grouped = Math.floor(minor / 100).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  return `${grouped},${(minor % 100).toString().padStart(2, '0')}${UAH}`;
}

/** Знижка у відсотках, округлена: 45 від 95 → «−53 %». */
export function formatDiscount(priceMinor: number, regularMinor: number | null): string | null {
  if (!regularMinor || regularMinor <= priceMinor) return null;
  const percent = Math.round((1 - priceMinor / regularMinor) * 100);
  return `−${percent} %`;
}

/** Час видачі у форматі 21:00 за місцевим часом. */
export function formatTime(iso: string): string {
  const d = new Date(iso);
  return `${d.getHours().toString().padStart(2, '0')}:${d.getMinutes().toString().padStart(2, '0')}`;
}

const UNIT: Record<StaffLot['unit'], [string, string, string]> = {
  pcs: ['шт', 'шт', 'шт'],
  sets: ['набір', 'набори', 'наборів'],
  portions: ['порція', 'порції', 'порцій'],
};

/** Українська множина: 1 набір, 2 набори, 5 наборів. */
export function plural(n: number, forms: [string, string, string]): string {
  const mod10 = n % 10;
  const mod100 = n % 100;
  if (mod10 === 1 && mod100 !== 11) return forms[0];
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return forms[1];
  return forms[2];
}

export function isLowStock(lot: StaffLot): boolean {
  return lot.status === 'active' && lot.quantity === 1;
}

/** Чернетка з ціною, не нижчою за звичайну: покупець побачить «знижку», якої немає (П1, П20). */
export function needsPriceCheck(lot: StaffLot): boolean {
  return lot.status === 'draft' && lot.regular_price_minor !== null && lot.regular_price_minor > 0 && lot.base_price_minor >= lot.regular_price_minor;
}

/** Підпис під назвою: «3 шт · до 21:00» або примітка чернетки; «Лишився останній» — окрема мітка поруч (П15). */
export function lotSubtitle(lot: StaffLot): string {
  if (lot.note) return lot.note;
  if (lot.status === 'sold_out') return `Розпродано · до ${formatTime(lot.pickup_to)}`;
  return `${lot.quantity} ${plural(lot.quantity, UNIT[lot.unit])} · до ${formatTime(lot.pickup_to)}`;
}

/** Джерело зображення: локальний ресурс (число з `require`) або адреса знімка. */
export function imageSource(photo: PhotoSource): number | { uri: string; headers?: Record<string, string> } {
  return typeof photo === 'string' ? { uri: photo } : photo;
}

/** Підписи алергенів українською (коди — як в API). */
export const ALLERGEN_LABEL: Record<import('./types').AllergenCode, string> = {
  gluten: 'Глютен',
  nuts: 'Горіхи',
  milk: 'Молоко',
  eggs: 'Яйця',
  soy: 'Соя',
  fish: 'Риба',
};
