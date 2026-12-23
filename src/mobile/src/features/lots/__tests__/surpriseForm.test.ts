import { createMockLotsService } from '../../../data/mockLots';
import { mayContain, surpriseQuote, validateSurprise, type SurpriseFields } from '../surpriseForm';

const M1 = { id: 'm1', base_price_minor: 6000, allergens: ['gluten', 'milk'] as const };
const M2 = { id: 'm2', base_price_minor: 4000, allergens: ['milk', 'eggs'] as const };
const M3 = { id: 'm3', base_price_minor: 3000, allergens: [] as const };

const valid: SurpriseFields = { hint: 'Випічка', menuItemIds: ['m1', 'm2'], value: '100', price: '50', quantity: '5' };

describe('surpriseForm', () => {
  it('M1 + M2: «Може містити» глютен, молоко, яйця; вартість 100 ₴, ціна 50 ₴ (TC-1.1, TC-2.2)', () => {
    const quote = surpriseQuote([M1, M2], 50);
    expect(quote).toEqual({ estimated_value_minor: 10000, suggested_price_minor: 5000, discount_percent: 50, allergens: ['gluten', 'milk', 'eggs'], menu_items_without_allergens: [], price_floor_minor: null });
    expect(mayContain(quote.allergens)).toEqual(['Глютен', 'Молоко', 'Яйця']);
  });

  it('пропонована ціна — вниз до цілих гривень; не менше 1 ₴ і менше за вартість, інакше її немає (TC-2.7)', () => {
    expect(surpriseQuote([{ id: 'a', base_price_minor: 9990, allergens: [] }], 50).suggested_price_minor).toBe(4900);
    expect(surpriseQuote([{ id: 'a', base_price_minor: 150, allergens: [] }], 50).suggested_price_minor).toBeNull();
  });

  it('позиції без алергенів — окремим списком для банера (TC-1.9, PRD 4.13.1)', () => {
    expect(surpriseQuote([M1, M3], 50).menu_items_without_allergens).toEqual(['m3']);
  });

  it('правильна форма дає значення в копійках', () => {
    expect(validateSurprise(valid)).toEqual({ ok: true, input: { surprise_hint: 'Випічка', menu_item_ids: ['m1', 'm2'], estimated_value_minor: 10000, base_price_minor: 5000, quantity: 5 } });
    expect(validateSurprise({ ...valid, value: '100,50', price: '49,5' })).toMatchObject({ ok: true, input: { estimated_value_minor: 10050, base_price_minor: 4950 } });
  });

  it('ціна 100 ₴ при вартості 100 ₴ — помилка повним реченням (TC-2.8)', () => {
    const result = validateSurprise({ ...valid, price: '100' });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.errors.price).toMatch(/^[А-ЯҐЄІЇ].*\.$/);
  });

  it('категорія, позиції, ціна від 1 ₴ і кількість від 1 — обовʼязкові (TC-1.6, TC-1.7, TC-1.11, TC-1.13)', () => {
    const result = validateSurprise({ hint: '  ', menuItemIds: [], value: '100', price: '0,50', quantity: '0' });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(Object.keys(result.errors).sort()).toEqual(['hint', 'menuItemIds', 'price', 'quantity']);
      for (const text of Object.values(result.errors)) expect(text).toMatch(/\.$/);
    }
    const notNumber = validateSurprise({ ...valid, value: 'багато' });
    expect(notNumber.ok).toBe(false);
  });
});

describe('заглушка поводиться як сервер', () => {
  it('створює чернетку «Сюрприз · Випічка» з підказкою й ручними значеннями лише за потреби', async () => {
    const lots = createMockLotsService({ delayMs: 0 });
    const quote = await lots.quoteSurprise(['menu-croissant', 'menu-bread']);
    expect(quote).toMatchObject({ estimated_value_minor: 14300, suggested_price_minor: 7100, allergens: ['gluten', 'nuts', 'milk'] });
    const lot = await lots.createSurprise({ surprise_hint: 'Випічка', menu_item_ids: ['menu-croissant', 'menu-bread'], quantity: 3, pickup_from: '2026-12-11T17:00:00.000Z', pickup_to: '2026-12-11T19:00:00.000Z' });
    expect(lot).toMatchObject({ name: 'Сюрприз · Випічка', status: 'draft', is_surprise: true, base_price_minor: 7100, estimated_value_minor: 14300, price_manual: false });
    const priced = await lots.updateSurprise(lot.id, { version: lot.version, base_price_minor: 9000 });
    expect(priced).toMatchObject({ base_price_minor: 9000, price_manual: true, version: 2 });
    await expect(lots.updateSurprise(lot.id, { version: 2, base_price_minor: 14300 })).rejects.toMatchObject({ code: 'VALIDATION' });
    await expect(lots.quoteSurprise(['menu-unknown'])).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});
