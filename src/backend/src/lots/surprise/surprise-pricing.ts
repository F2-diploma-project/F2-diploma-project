import type { PoolClient } from 'pg';
import { costFloor } from '../domain/lot-price';

/** Fallback when the venue row is gone mid-transaction; the column itself defaults to the same values (PRD 4.12). */
export const DEFAULT_SURPRISE_DISCOUNT_PERCENT = 50;

/** The venue's «Ціни лотів» settings a surprise is priced with. */
export interface SurprisePricing {
  discountPercent: number;
  minMarkupPercent: number;
}

/**
 * Reads the venue discount and minimum markup inside the caller's transaction (PRD 4.12). One place only;
 * per-item POS discounts never apply to a surprise (FR-4.5). Fixed SQL text, no interpolation.
 */
export async function venueSurprisePricing(client: PoolClient, venueId: string): Promise<SurprisePricing> {
  const result = await client.query<{ lot_discount_percent: number; min_markup_percent: number }>(
    'SELECT lot_discount_percent, min_markup_percent FROM venues WHERE id = $1',
    [venueId],
  );
  const row = result.rows[0];
  return { discountPercent: row?.lot_discount_percent ?? DEFAULT_SURPRISE_DISCOUNT_PERCENT, minMarkupPercent: row?.min_markup_percent ?? 0 };
}

/**
 * «Не в збиток» for a pack (Maria, 2026-12-23): the sum of the cost floors of its items, with the same per-item rule
 * as a plain lot. Items with no known cost add nothing; null when no item has a cost (no floor at all).
 */
export function surpriseFloor(costs: readonly (number | null)[], minMarkupPercent: number): number | null {
  const known = costs.filter((cost): cost is number => cost !== null);
  return known.length === 0 ? null : known.reduce((sum, cost) => sum + costFloor(cost, minMarkupPercent), 0);
}

/** Estimated value of the pack: one of each item at its regular menu price; per-item discounts do not apply (PRD 4.5). */
export function estimateValue(items: readonly { basePriceMinor: number }[]): number {
  return items.reduce((sum, item) => sum + item.basePriceMinor, 0);
}

/**
 * Suggested price: the value minus the discount, rounded down to whole hryvnias (PRD 4.13.8), lifted to the pack's
 * cost floor rounded up to whole hryvnias. Null when that leaves less than 1 hryvnia or no saving at all: then the
 * venue must type a price (a typed price below the floor is allowed and marked below cost, as for a plain lot).
 */
export function suggestPrice(valueMinor: number, discountPercent: number, floorMinor: number | null = null): number | null {
  const discounted = Math.floor((valueMinor * (100 - discountPercent)) / 10_000) * 100;
  const price = floorMinor !== null && discounted < floorMinor ? Math.ceil(floorMinor / 100) * 100 : discounted;
  return price < 100 || price >= valueMinor ? null : price;
}

/** "May contain": every allergen of every item, once, in the order first seen (PRD 4.4). */
export function unionAllergens(items: readonly { allergens: readonly string[] }[]): string[] {
  return [...new Set(items.flatMap((item) => item.allergens))];
}

/** The name of a surprise is built from its hint, never typed (PRD 4.14.1). */
export function surpriseName(hint: string): string {
  return `Сюрприз · ${hint}`;
}
