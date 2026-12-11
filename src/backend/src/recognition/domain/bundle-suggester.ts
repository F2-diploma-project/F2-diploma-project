import { draftPrice } from './draft-defaults';

export interface BundleComponent {
  /** The menu item name (FR-16a builds the set name from it). */
  name: string;
  categoryId: string;
  quantity: number;
  menuPriceMinor: number;
}

export interface CategoryPair {
  categoryAId: string;
  categoryBId: string;
}

export interface BundleSuggestion {
  name: string;
  items: { name: string; quantity: number }[];
  quantity: number;
  price_minor: number;
  regular_price_minor: number;
}

function build(parts: BundleComponent[]): BundleSuggestion {
  return {
    name: `Сет «${parts.map((part) => part.name).join(' + ')}»`,
    items: parts.map((part) => ({ name: part.name, quantity: 1 })),
    quantity: Math.min(...parts.map((part) => part.quantity)),
    price_minor: parts.reduce((sum, part) => sum + draftPrice(part.menuPriceMinor), 0),
    regular_price_minor: parts.reduce((sum, part) => sum + part.menuPriceMinor, 0),
  };
}

/**
 * FR-16a: from the auto-accepted items returns at most one set, the candidate with the largest quantity.
 * A set of three needs all three category pairs. On equal quantity the set with more components
 * wins, then the earlier one in input order (neither tie-break is in FR-16a; awaiting Maria's answer).
 */
export function suggestBundle(items: BundleComponent[], pairs: CategoryPair[]): BundleSuggestion | null {
  const paired = new Set<string>();
  for (const pair of pairs) {
    paired.add(`${pair.categoryAId}|${pair.categoryBId}`);
    paired.add(`${pair.categoryBId}|${pair.categoryAId}`);
  }
  const together = (a: BundleComponent, b: BundleComponent): boolean => paired.has(`${a.categoryId}|${b.categoryId}`);

  const candidates: BundleComponent[][] = [];
  for (let i = 0; i < items.length; i++) {
    for (let j = i + 1; j < items.length; j++) {
      const a = items[i] as BundleComponent;
      const b = items[j] as BundleComponent;
      if (together(a, b)) candidates.push([a, b]);
    }
  }
  for (let i = 0; i < items.length; i++) {
    for (let j = i + 1; j < items.length; j++) {
      for (let k = j + 1; k < items.length; k++) {
        const a = items[i] as BundleComponent;
        const b = items[j] as BundleComponent;
        const c = items[k] as BundleComponent;
        if (together(a, b) && together(b, c) && together(a, c)) candidates.push([a, b, c]);
      }
    }
  }

  let best: BundleComponent[] | null = null;
  let bestQuantity = 0;
  for (const candidate of candidates) {
    const quantity = Math.min(...candidate.map((part) => part.quantity));
    if (quantity > bestQuantity || (quantity === bestQuantity && best !== null && candidate.length > best.length)) {
      best = candidate;
      bestQuantity = quantity;
    }
  }
  return best === null ? null : build(best);
}
