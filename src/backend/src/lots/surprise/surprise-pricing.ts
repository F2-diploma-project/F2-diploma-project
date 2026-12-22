import type { PoolClient } from 'pg';

/**
 * The venue discount the suggested surprise price starts from. One place only: PRD 4.12 says 50 % until the POS
 * integration is merged, then the venue's own discount setting is read here (the signature already allows a query).
 */
export const DEFAULT_SURPRISE_DISCOUNT_PERCENT = 50;

/** Reads a venue's discount inside the caller's transaction. */
export type DiscountSource = (client: PoolClient, venueId: string) => Promise<number>;

/** Until the venue setting exists every venue gets the default; the type already carries the future query's inputs. */
export const surpriseDiscountPercent: DiscountSource = () => Promise.resolve(DEFAULT_SURPRISE_DISCOUNT_PERCENT);

/** Estimated value of the pack: one of each item at its regular menu price; per-item discounts do not apply (PRD 4.5). */
export function estimateValue(items: readonly { basePriceMinor: number }[]): number {
  return items.reduce((sum, item) => sum + item.basePriceMinor, 0);
}

/**
 * Suggested price: the value minus the discount, rounded down to whole hryvnias (PRD 4.13.8).
 * Null when that leaves less than 1 hryvnia or no saving at all: then the venue must type a price.
 */
export function suggestPrice(valueMinor: number, discountPercent: number): number | null {
  const price = Math.floor((valueMinor * (100 - discountPercent)) / 10_000) * 100;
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
