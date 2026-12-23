import { type BundleComponent, suggestBundle } from './bundle-suggester';

const pairs = [
  { categoryAId: 'c1', categoryBId: 'c2' },
  { categoryAId: 'c2', categoryBId: 'c3' },
  { categoryAId: 'c1', categoryBId: 'c3' },
];

const item = (
  name: string,
  categoryId: string,
  quantity: number,
  menuPriceMinor: number,
  extra: Partial<BundleComponent> = {},
): BundleComponent => ({
  name,
  categoryId,
  quantity,
  menuPriceMinor,
  ...extra,
});

/** Venue pricing settings the suggester now receives (the bundle price is the sum of the parts' lot prices). */
const pricing = { venueDiscountPercent: 50, minMarkupPercent: 0 };

describe('bundle suggester', () => {
  it('a pair of paired categories -> a set of two with summed prices and minimum quantity', () => {
    const result = suggestBundle([item('Борщ', 'c1', 3, 12000), item('Компот', 'c2', 5, 4001)], pairs, pricing);

    expect(result).toEqual({
      name: 'Сет «Борщ + Компот»',
      items: [
        { name: 'Борщ', quantity: 1 },
        { name: 'Компот', quantity: 1 },
      ],
      quantity: 3,
      regular_price_minor: 16001,
      price_minor: 6000 + 2001,
    });
  });

  it('the pair stored in either order is recognised', () => {
    const swapped = [{ categoryAId: 'c2', categoryBId: 'c1' }];
    expect(suggestBundle([item('A', 'c1', 1, 100), item('B', 'c2', 1, 100)], swapped, pricing)).not.toBeNull();
  });

  it('three items with all three category pairs -> a set of three', () => {
    const result = suggestBundle([item('А', 'c1', 4, 1000), item('Б', 'c2', 4, 2000), item('В', 'c3', 6, 3000)], pairs, pricing);

    expect(result).toMatchObject({
      name: 'Сет «А + Б + В»',
      quantity: 4,
      regular_price_minor: 6000,
      price_minor: 500 + 1000 + 1500,
    });
    expect(result?.items).toHaveLength(3);
  });

  it('a pair with a larger quantity beats the set of three (FR-16a: the largest quantity wins)', () => {
    const result = suggestBundle([item('А', 'c1', 4, 1000), item('Б', 'c2', 2, 2000), item('В', 'c3', 6, 3000)], pairs, pricing);

    expect(result).toMatchObject({ name: 'Сет «А + В»', quantity: 4 });
  });

  it('equal quantities -> the set with more components (open question, see report)', () => {
    const result = suggestBundle([item('А', 'c1', 3, 1000), item('Б', 'c2', 3, 2000), item('В', 'c3', 3, 3000)], pairs, pricing);

    expect(result?.items).toHaveLength(3);
  });

  it('three items with only two of the three pairs -> a set of two, never of three', () => {
    const partial = [
      { categoryAId: 'c1', categoryBId: 'c2' },
      { categoryAId: 'c2', categoryBId: 'c3' },
    ];
    const result = suggestBundle([item('А', 'c1', 4, 1000), item('Б', 'c2', 2, 2000), item('В', 'c3', 6, 3000)], partial, pricing);

    expect(result?.items).toHaveLength(2);
  });

  it('several sets fit -> one is returned, the one with the largest quantity', () => {
    const result = suggestBundle(
      [item('А', 'c1', 1, 1000), item('Б', 'c2', 1, 1000), item('Г', 'c1', 7, 1000), item('Д', 'c2', 9, 1000)],
      [{ categoryAId: 'c1', categoryBId: 'c2' }],
      pricing,
    );

    expect(result).toMatchObject({ name: 'Сет «Г + Д»', quantity: 7 });
  });

  it('no pair, one item, or none -> null', () => {
    expect(suggestBundle([item('А', 'c1', 1, 100), item('Б', 'c4', 1, 100)], pairs, pricing)).toBeNull();
    expect(suggestBundle([item('А', 'c1', 1, 100)], pairs, pricing)).toBeNull();
    expect(suggestBundle([], pairs, pricing)).toBeNull();
  });

  it('two items of the same category are not a pair', () => {
    expect(suggestBundle([item('А', 'c1', 1, 100), item('Б', 'c1', 1, 100)], pairs, pricing)).toBeNull();
  });

  it('the draft price of each component keeps the 1 kopeck floor', () => {
    expect(suggestBundle([item('А', 'c1', 1, 1), item('Б', 'c2', 1, 1)], pairs, pricing)).toMatchObject({
      regular_price_minor: 2,
      price_minor: 2,
    });
  });

  it('the set price is the sum of lotPrice of the parts: cost floor and item discount apply per part', () => {
    const result = suggestBundle(
      [
        item('Борщ', 'c1', 2, 9000, { costPriceMinor: 7000 }), // floor 7000 beats 4500
        item('Компот', 'c2', 2, 1000, { itemDiscountPercent: 20 }), // 800
      ],
      pairs,
      pricing,
    );

    expect(result).toMatchObject({ regular_price_minor: 10000, price_minor: 7000 + 800 });
  });

  it('the set price uses the venue settings', () => {
    const result = suggestBundle([item('А', 'c1', 1, 1000), item('Б', 'c2', 1, 1000)], pairs, {
      venueDiscountPercent: 30,
      minMarkupPercent: 0,
    });

    expect(result).toMatchObject({ price_minor: 1400 });
  });
});
