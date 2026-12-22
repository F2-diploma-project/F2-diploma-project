import { estimateValue, suggestPrice, surpriseName, unionAllergens } from './surprise-pricing';

describe('surprise pricing (PRD 4.4, 4.13.8)', () => {
  it('estimates the value as the sum of the menu prices, one of each item (TC-3.1)', () => {
    expect(estimateValue([{ basePriceMinor: 6000 }, { basePriceMinor: 4000 }])).toBe(10000);
  });

  it('suggests the value minus the venue discount, rounded down to whole hryvnias (TC-3.10, TC-3.11)', () => {
    expect(suggestPrice(10000, 50)).toBe(5000);
    expect(suggestPrice(9990, 50)).toBe(4900);
    expect(suggestPrice(26050, 50)).toBe(13000);
  });

  it('suggests nothing when the rounded price is below 1 hryvnia or not below the value (TC-3.12)', () => {
    expect(suggestPrice(150, 50)).toBeNull();
    expect(suggestPrice(100, 0)).toBeNull();
    expect(suggestPrice(10000, 0)).toBeNull();
  });

  it('joins the allergens of the items without repeats, in first-seen order (TC-1.8, TC-3.13)', () => {
    expect(
      unionAllergens([{ allergens: ['gluten', 'milk'] }, { allergens: [] }, { allergens: ['milk', 'eggs'] }]),
    ).toEqual(['gluten', 'milk', 'eggs']);
    expect(unionAllergens([{ allergens: [] }])).toEqual([]);
  });

  it('names the surprise after its category (PRD 4.14.1, TC-1.15)', () => {
    expect(surpriseName('Випічка')).toBe('Сюрприз · Випічка');
  });
});
