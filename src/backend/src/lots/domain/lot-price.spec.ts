import { costFloor, lotPrice } from './lot-price';

const base = { venueDiscountPercent: 50, minMarkupPercent: 0 };

describe('costFloor', () => {
  it.each([
    [7000, 0, 7000],
    [7000, 10, 7700],
    [999, 10, 1099], // 1098.9 -> ceil
    [1, 1, 2], // 1.01 -> ceil
    [0, 50, 0],
  ])('cost %i markup %i%% -> %i', (cost, markup, expected) => {
    expect(costFloor(cost, markup)).toBe(expected);
  });
});

describe('lotPrice', () => {
  it('menu 9999 at 50% -> 5000 (half up)', () => {
    expect(lotPrice({ ...base, menuPriceMinor: 9999 })).toEqual({ priceMinor: 5000, floorApplied: false, floorAboveMenu: false });
  });

  it.each([
    [1, 1],
    [2, 1],
    [3, 2],
    [12345, 6173],
    [12000, 6000],
    [100, 50],
  ])('keeps the old Snap & Sell results at 50%%: menu %i -> %i', (menu, expected) => {
    expect(lotPrice({ ...base, menuPriceMinor: menu }).priceMinor).toBe(expected);
  });

  it('never goes below 1 kopeck', () => {
    expect(lotPrice({ ...base, menuPriceMinor: 0 }).priceMinor).toBe(1);
    expect(lotPrice({ ...base, menuPriceMinor: 1, venueDiscountPercent: 90 }).priceMinor).toBe(1);
  });

  it('item discount overrides the venue discount', () => {
    expect(lotPrice({ ...base, menuPriceMinor: 10000, itemDiscountPercent: 20 }).priceMinor).toBe(8000);
  });

  it('null item discount falls back to the venue discount', () => {
    expect(lotPrice({ ...base, menuPriceMinor: 10000, itemDiscountPercent: null }).priceMinor).toBe(5000);
  });

  it('rounds half up for other percentages', () => {
    // 1005 * 0.7 = 703.5 -> 704
    expect(lotPrice({ ...base, menuPriceMinor: 1005, venueDiscountPercent: 30 }).priceMinor).toBe(704);
  });

  it('cost above the discounted price -> price = cost floor, floorApplied', () => {
    expect(lotPrice({ ...base, menuPriceMinor: 9000, costPriceMinor: 7000 })).toEqual({
      priceMinor: 7000,
      floorApplied: true,
      floorAboveMenu: false,
    });
  });

  it('cost 7000 with markup 10% -> 7700', () => {
    expect(lotPrice({ ...base, menuPriceMinor: 9000, costPriceMinor: 7000, minMarkupPercent: 10 })).toMatchObject({
      priceMinor: 7700,
      floorApplied: true,
    });
  });

  it('discounted price above the floor is untouched', () => {
    expect(lotPrice({ ...base, menuPriceMinor: 9000, costPriceMinor: 3000 })).toEqual({
      priceMinor: 4500,
      floorApplied: false,
      floorAboveMenu: false,
    });
  });

  it('discounted price exactly equal to the floor -> no floor applied', () => {
    expect(lotPrice({ ...base, menuPriceMinor: 9000, costPriceMinor: 4500 })).toMatchObject({
      priceMinor: 4500,
      floorApplied: false,
    });
  });

  it('floor above the menu price -> price = menu price, floorAboveMenu', () => {
    expect(lotPrice({ ...base, menuPriceMinor: 5000, costPriceMinor: 6000 })).toEqual({
      priceMinor: 5000,
      floorApplied: false,
      floorAboveMenu: true,
    });
  });

  it('floor equal to the menu price is not "above"', () => {
    expect(lotPrice({ ...base, menuPriceMinor: 5000, costPriceMinor: 5000 })).toEqual({
      priceMinor: 5000,
      floorApplied: true,
      floorAboveMenu: false,
    });
  });

  it('no cost (null or undefined) -> no floor, even with markup', () => {
    expect(lotPrice({ ...base, menuPriceMinor: 9000, costPriceMinor: null, minMarkupPercent: 50 })).toEqual({
      priceMinor: 4500,
      floorApplied: false,
      floorAboveMenu: false,
    });
    expect(lotPrice({ ...base, menuPriceMinor: 9000, minMarkupPercent: 50 }).floorApplied).toBe(false);
  });

  it('item discount and cost floor combine', () => {
    expect(lotPrice({ ...base, menuPriceMinor: 10000, itemDiscountPercent: 80, costPriceMinor: 4000 })).toMatchObject({
      priceMinor: 4000,
      floorApplied: true,
    });
  });
});
