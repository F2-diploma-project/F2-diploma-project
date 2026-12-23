import { nameBesideSurpriseTag, surpriseQuote } from '../surprise';

describe('nameBesideSurpriseTag (рішення Марії, 2026-12-22)', () => {
  it('поруч із міткою «Сюрприз» лишає лише категорію', () => {
    expect(nameBesideSurpriseTag('Сюрприз · Випічка')).toBe('Випічка');
  });

  it('інша назва чи порожня категорія — без змін', () => {
    expect(nameBesideSurpriseTag('Круасан')).toBe('Круасан');
    expect(nameBesideSurpriseTag('Сюрприз · ')).toBe('Сюрприз · ');
  });
});

describe('surpriseQuote: заглушка рахує, як сервер (PRD 4.12, рішення Марії 2026-12-23)', () => {
  const items = [
    { id: 'a', base_price_minor: 6000, allergens: [], cost_price_minor: 4000 },
    { id: 'b', base_price_minor: 4000, allergens: [], cost_price_minor: 3000 },
  ];

  it('поріг пакунка — сума порогів позицій; пропозиція не нижча за поріг', () => {
    expect(surpriseQuote(items, 50, 10)).toMatchObject({ estimated_value_minor: 10000, suggested_price_minor: 7700, price_floor_minor: 7700 });
  });

  it('без собівартості порога немає; поріг від вартості й вище — пропозиції немає', () => {
    expect(surpriseQuote(items.map((i) => ({ ...i, cost_price_minor: null })), 50, 10)).toMatchObject({ suggested_price_minor: 5000, price_floor_minor: null });
    expect(surpriseQuote([{ ...items[0]!, cost_price_minor: 9500 }, items[1]!], 50, 10).suggested_price_minor).toBeNull();
  });
});
