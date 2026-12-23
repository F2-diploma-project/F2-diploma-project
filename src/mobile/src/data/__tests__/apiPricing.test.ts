import { createApiClient } from '../api/client';
import { createApiLotsService, createApiMenuService, createApiPricingService } from '../api/data';
import { PRICING_DEFAULTS, PricingError, validatePricing } from '../pricing';
import { createMockBackend } from '../mockStore';
import { createFakeApi, json, tokenPair } from '../__fixtures__/fakeApi';

const BASE = 'http://api.test';
const ID = '3f2b8c1e-0000-4000-8000-000000000001';
const SETTINGS = { lot_discount_percent: 50, min_markup_percent: 0 };
const lot = (over: Record<string, unknown> = {}) => ({ id: ID, menu_item_id: null, name: 'Круасан', description: null, base_price_minor: 4500, currency: 'UAH', quantity: 5, pickup_from: '2026-12-11T17:00:00.000Z', pickup_to: '2026-12-11T19:00:00.000Z', allergens: [], is_bundle: false, bundle_items: [], status: 'draft', source: 'pos', below_cost: true, version: 1, published_at: null, created_at: '2026-12-11T10:00:00.000Z', updated_at: '2026-12-11T10:00:00.000Z', ...over });
const item = (over: Record<string, unknown> = {}) => ({ id: ID, name: 'Круасан', category_id: ID, base_price_minor: 9500, allergens: [], source: 'pos', external_id: '7', photo_url: null, version: 1, created_at: '2026-12-11T10:00:00.000Z', updated_at: '2026-12-11T10:00:00.000Z', cost_price_minor: 3800, discount_percent: 30, ...over });

function setup(routes: Parameters<typeof createFakeApi>[0]) {
  const fake = createFakeApi({ 'POST /v1/auth/login': [json(200, tokenPair(1))], ...routes });
  const client = createApiClient({ baseUrl: BASE, storage: fake.storage, fetchFn: fake.fetchFn, timeoutMs: 50 });
  return { ...fake, pricing: createApiPricingService(client), lots: createApiLotsService(client), menu: createApiMenuService(client), login: () => client.login('admin.maria', 'correct-horse-battery') };
}
const last = (t: { calls: { method: string; url: string; body: unknown }[] }) => t.calls[t.calls.length - 1];

describe('«Ціни лотів» через бекенд (/v1/venue/pricing-settings)', () => {
  it('get: 200 → налаштування', async () => {
    const t = setup({ 'GET /v1/venue/pricing-settings': [json(200, SETTINGS)] });
    await t.login();
    await expect(t.pricing.get()).resolves.toEqual(SETTINGS);
  });

  it('update: PATCH лише з переданими полями', async () => {
    const t = setup({ 'PATCH /v1/venue/pricing-settings': [json(200, { ...SETTINGS, min_markup_percent: 15 })] });
    await t.login();
    await expect(t.pricing.update({ min_markup_percent: 15 })).resolves.toEqual({ ...SETTINGS, min_markup_percent: 15 });
    expect(last(t)).toMatchObject({ method: 'PATCH', url: `${BASE}/v1/venue/pricing-settings`, body: { min_markup_percent: 15 } });
  });

  it.each([
    ['400 → VALIDATION', json(400, { code: 'VALIDATION_ERROR', message: 'x' }), 'VALIDATION'],
    ['403 → FORBIDDEN', json(403, { code: 'FORBIDDEN', message: 'x' }), 'FORBIDDEN'],
    ['немає зв’язку → NETWORK', 'offline' as const, 'NETWORK'],
  ])('update: %s', async (_n, reply, code) => {
    const t = setup({ 'PATCH /v1/venue/pricing-settings': [reply] });
    await t.login();
    const err = await t.pricing.update({ lot_discount_percent: 40 }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(PricingError);
    expect(err).toMatchObject({ code });
  });

  it('validatePricing: межі 10–90 і 0–100', () => {
    expect(PRICING_DEFAULTS).toEqual(SETTINGS);
    expect(validatePricing({ lot_discount_percent: 10, min_markup_percent: 0 })).toEqual({ lot_discount_percent: null, min_markup_percent: null });
    expect(validatePricing({ lot_discount_percent: 90, min_markup_percent: 100 })).toEqual({ lot_discount_percent: null, min_markup_percent: null });
    expect(validatePricing({ lot_discount_percent: 9, min_markup_percent: 101 })).toEqual({ lot_discount_percent: 'Від 10 до 90', min_markup_percent: 'Від 0 до 100' });
    expect(validatePricing({ lot_discount_percent: 91, min_markup_percent: -1 }).lot_discount_percent).toBe('Від 10 до 90');
  });

  it('заглушка: типові 50 і 0; update зберігає й відхиляє поза межами', async () => {
    const b = createMockBackend({ delayMs: 0 });
    await expect(b.pricing.get()).resolves.toEqual(SETTINGS);
    await expect(b.pricing.update({ lot_discount_percent: 30 })).resolves.toEqual({ ...SETTINGS, lot_discount_percent: 30 });
    await expect(b.pricing.update({ lot_discount_percent: 5 })).rejects.toMatchObject({ code: 'VALIDATION' });
  });
});

describe('собівартість і знижка позиції, below_cost лота (контракт API)', () => {
  it('меню: cost_price_minor і discount_percent доходять до застосунку', async () => {
    const t = setup({ 'GET /v1/venue/menu-items/3f2b8c1e-0000-4000-8000-000000000001': [json(200, item())] });
    await t.login();
    await expect(t.menu.get(ID)).resolves.toMatchObject({ cost_price_minor: 3800, discount_percent: 30 });
  });

  it('меню: відповідь касира без цих ключів — ключів немає й у застосунку', async () => {
    const { cost_price_minor: _c, discount_percent: _d, ...cashier } = item();
    const t = setup({ 'GET /v1/venue/menu-items/3f2b8c1e-0000-4000-8000-000000000001': [json(200, cashier)] });
    await t.login();
    const got = await t.menu.get(ID);
    expect(got).not.toHaveProperty('cost_price_minor');
    expect(got).not.toHaveProperty('discount_percent');
  });

  it('меню: PATCH передає discount_percent: null (порожня знижка)', async () => {
    const t = setup({ 'PATCH /v1/venue/menu-items/3f2b8c1e-0000-4000-8000-000000000001': [json(200, item({ discount_percent: null }))] });
    await t.login();
    await t.menu.update(ID, { version: 1, discount_percent: null });
    expect(last(t).body).toEqual({ version: 1, discount_percent: null });
  });

  it('лот: below_cost і price_floor_minor (адмін) доходять до застосунку', async () => {
    const t = setup({ 'GET /v1/venue/lots/3f2b8c1e-0000-4000-8000-000000000001': [json(200, lot({ price_floor_minor: 7000 })), json(200, lot())] });
    await t.login();
    await expect(t.lots.get(ID)).resolves.toMatchObject({ below_cost: true, price_floor_minor: 7000 });
    const cashier = await t.lots.get(ID);
    expect(cashier.below_cost).toBe(true);
    expect(cashier.price_floor_minor ?? null).toBeNull();
  });
});
