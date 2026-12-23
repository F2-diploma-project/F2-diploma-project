export interface LotPriceInput {
  menuPriceMinor: number;
  /** The item's own discount; null/undefined falls back to the venue discount. */
  itemDiscountPercent?: number | null;
  venueDiscountPercent: number;
  /** The item's cost price; null/undefined means no floor. */
  costPriceMinor?: number | null;
  minMarkupPercent: number;
}

export interface LotPriceResult {
  priceMinor: number;
  /** The cost floor lifted the discounted price. */
  floorApplied: boolean;
  /** The cost floor is above the menu price; the price is capped at the menu price. */
  floorAboveMenu: boolean;
}

/** The lowest price that covers the cost plus the markup, rounded up to the kopeck. */
export function costFloor(costPriceMinor: number, minMarkupPercent: number): number {
  return Math.ceil((costPriceMinor * (100 + minMarkupPercent)) / 100);
}

/**
 * «Не в збиток» (PRD 4.12): menu price minus the item (or venue) discount, half-up to the kopeck,
 * lifted to the cost floor, capped at the menu price and at least 1 kopeck. Pure integer kopecks.
 */
export function lotPrice(input: LotPriceInput): LotPriceResult {
  const { menuPriceMinor } = input;
  const discount = input.itemDiscountPercent ?? input.venueDiscountPercent;
  const discounted = Math.floor((menuPriceMinor * (100 - discount) + 50) / 100);
  const floor = input.costPriceMinor == null ? null : costFloor(input.costPriceMinor, input.minMarkupPercent);

  let price = discounted;
  let floorApplied = false;
  let floorAboveMenu = false;
  if (floor !== null && floor > menuPriceMinor) {
    price = menuPriceMinor;
    floorAboveMenu = true;
  } else if (floor !== null && floor > discounted) {
    price = floor;
    floorApplied = true;
  }
  return { priceMinor: Math.max(1, Math.min(price, menuPriceMinor)), floorApplied, floorAboveMenu };
}
