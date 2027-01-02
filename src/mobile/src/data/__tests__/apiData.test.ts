import { createApiClient } from '../api/client';
import { createApiLotsService, createApiMenuService, createApiPickupService, createApiStaffService } from '../api/data';
import { createFakeApi, json, tokenPair } from '../__fixtures__/fakeApi';
import { MenuError } from '../menu';
import { PickupError } from '../pickup';
import { StaffError } from '../staff';
import { LotError } from '../types';

const BASE = 'http://api.test';
const LOT_ID = '3f2b8c1e-0000-4000-8000-000000000001';
const STAFF_ID = '0b8f0a9e-1111-4000-8000-000000000002';
const ITEM_ID = '5a1c2d3e-2222-4000-8000-000000000003';
const CATEGORY_ID = '6b2d3e4f-3333-4000-8000-000000000004';

/** Лот так, як його віддає сервер (`VenueLot`). */
const venueLot = (over: Record<string, unknown> = {}) => ({
  id: LOT_ID,
  menu_item_id: null,
  name: 'Круасан з маслом',
  description: null,
  base_price_minor: 4500,
  currency: 'UAH',
  quantity: 5,
  pickup_from: '2026-12-11T17:00:00.000Z',
  pickup_to: '2026-12-11T19:00:00.000Z',
  allergens: ['gluten', 'milk'],
  is_bundle: false,
  bundle_items: [],
  status: 'draft',
  version: 1,
  published_at: null,
  created_at: '2026-12-11T10:00:00.000Z',
  updated_at: '2026-12-11T10:00:00.000Z',
  ...over,
});

/** Позиція меню так, як її віддає сервер (`MenuItem`). */
const menuItem = (over: Record<string, unknown> = {}) => ({
  id: ITEM_ID,
  name: 'Круасан з мигдалем',
  category_id: CATEGORY_ID,
  base_price_minor: 9500,
  allergens: ['gluten', 'nuts'],
  photo_url: null,
  version: 1,
  created_at: '2026-12-11T10:00:00.000Z',
  updated_at: '2026-12-11T10:00:00.000Z',
  ...over,
});

const staff = (over: Record<string, unknown> = {}) => ({
  id: STAFF_ID,
  login: 'cashier.ivan',
  display_name: 'Іван Петренко',
  role: 'cashier',
  is_active: true,
  created_at: '2026-12-11T10:00:00.000Z',
  ...over,
});

const preview = (over: Record<string, unknown> = {}) => ({
  order_id: '7c9e6679-7425-40de-944b-e07fc1f90ae7',
  confirmation_code: 'K7Q-4M2',
  lot_name: 'Сет «Круасан + кава»',
  photo_url: null,
  quantity: 2,
  unit_price_minor: 6900,
  total_minor: 13800,
  currency: 'UAH',
  pickup_from: '2026-12-11T17:00:00.000Z',
  pickup_to: '2026-12-11T19:00:00.000Z',
  status: 'awaiting_pickup',
  redeemed_at: null,
  ...over,
});

async function setup(routes: Parameters<typeof createFakeApi>[0]) {
  const fake = createFakeApi({ 'POST /v1/auth/login': [json(200, tokenPair(1))], ...routes });
  const client = createApiClient({ baseUrl: BASE, storage: fake.storage, fetchFn: fake.fetchFn, timeoutMs: 50 });
  await client.login('cashier.olena', 'correct-horse-battery');
  const requests = () => fake.calls.slice(1);
  return { ...fake, requests, lots: createApiLotsService(client), pickup: createApiPickupService(client), staff: createApiStaffService(client), menu: createApiMenuService(client) };
}

describe('службове фото пакунка сюрпризу (Зріз 6, R10)', () => {
  it('на видачі — адреса API з токеном, сюрприз позначено, склад не приходить', async () => {
    const t = await setup({
      'POST /v1/venue/redemptions/lookup': [
        json(200, preview({ lot_name: 'Сюрприз · Випічка', photo_url: '/v1/venue/lots/l1/photo?v=f1', is_surprise: true, surprise_hint: 'Випічка' })),
      ],
    });
    const order = await t.pickup.lookup({ token: 'K7Q4M2K7Q4M2K7Q4M2K7Q4M2K7Q4M2K7Q4M2K7Q4' });
    expect(order).toMatchObject({ is_surprise: true, surprise_hint: 'Випічка' });
    expect(order.photo).toEqual({ uri: `${BASE}/v1/venue/lots/l1/photo?v=f1`, headers: { Authorization: 'Bearer access-1' } });
  });
});

describe('сюрприз через бекенд (Зріз 8a)', () => {
  const surpriseLot = (over: Record<string, unknown> = {}) =>
    venueLot({
      name: 'Сюрприз · Випічка', is_surprise: true, surprise_hint: 'Випічка', estimated_value_minor: 10000, base_price_minor: 5000,
      menu_item_ids: ['m1', 'm2'], estimated_value_manual: false, price_manual: false, photo_url: `/v1/venue/lots/${LOT_ID}/photo?v=f1`, ...over,
    });

  it('підказка, створення й зміна — поля контракту; фото пакунка — з токеном (TC-5.4, R25)', async () => {
    const quote = { estimated_value_minor: 10000, suggested_price_minor: 5000, discount_percent: 50, allergens: ['gluten', 'milk', 'eggs'], menu_items_without_allergens: [] };
    const t = await setup({
      'POST /v1/venue/lots/surprise-quote': [json(200, quote)],
      'POST /v1/venue/lots': [json(201, surpriseLot())],
      [`PATCH /v1/venue/lots/${LOT_ID}`]: [json(200, surpriseLot({ quantity: 3, version: 2 }))],
    });
    await expect(t.lots.quoteSurprise(['m1', 'm2'])).resolves.toEqual(quote);
    expect(t.requests()[0]?.body).toEqual({ menu_item_ids: ['m1', 'm2'] });

    const created = await t.lots.createSurprise({ surprise_hint: 'Випічка', menu_item_ids: ['m1', 'm2'], quantity: 5, pickup_from: '2026-12-11T17:00:00.000Z', pickup_to: '2026-12-11T19:00:00.000Z' });
    expect(t.requests()[1]?.body).toEqual({ is_surprise: true, surprise_hint: 'Випічка', menu_item_ids: ['m1', 'm2'], quantity: 5, pickup_from: '2026-12-11T17:00:00.000Z', pickup_to: '2026-12-11T19:00:00.000Z' });
    expect(created).toMatchObject({ is_surprise: true, surprise_hint: 'Випічка', estimated_value_minor: 10000, menu_item_ids: ['m1', 'm2'], price_manual: false });
    expect(created.photo).toEqual({ uri: `${BASE}/v1/venue/lots/${LOT_ID}/photo?v=f1`, headers: { Authorization: 'Bearer access-1' } });

    await t.lots.updateSurprise(LOT_ID, { version: 1, quantity: 3 });
    expect(t.requests()[2]).toMatchObject({ method: 'PATCH', body: { version: 1, quantity: 3 } });
  });

  it('фото пакунка: multipart PUT; не фото й завеликий файл — свої помилки (TC-4.12)', async () => {
    const t = await setup({
      [`PUT /v1/venue/lots/${LOT_ID}/photo`]: [
        json(200, surpriseLot()),
        json(400, { code: 'INVALID_IMAGE', message: 'x' }),
        json(413, { code: 'IMAGE_TOO_LARGE', message: 'x', details: { max_bytes: 5242880 } }),
      ],
    });
    await t.lots.uploadPhoto(LOT_ID, { uri: 'file://a.jpg', mimeType: 'image/jpeg' });
    expect(t.requests()[0]?.method).toBe('PUT');
    await expect(t.lots.uploadPhoto(LOT_ID, { uri: 'file://a.txt', mimeType: 'text/plain' })).rejects.toMatchObject({ code: 'INVALID_IMAGE' });
    await expect(t.lots.uploadPhoto(LOT_ID, { uri: 'file://big.jpg', mimeType: 'image/jpeg' })).rejects.toMatchObject({ code: 'IMAGE_TOO_LARGE' });
  });
});

describe('лоти через бекенд', () => {
  it('список вкладки збирає всі сторінки й переводить лот у вигляд застосунку', async () => {
    const t = await setup({
      'GET /v1/venue/lots?status=active&limit=100': [json(200, { items: [venueLot({ status: 'active' })], next_cursor: 'c 2' })],
      'GET /v1/venue/lots?status=active&limit=100&cursor=c%202': [json(200, { items: [venueLot({ id: 'lot-2', status: 'active', is_bundle: true, bundle_items: [{ name: 'Кава', quantity: 1 }, { name: 'Круасан', quantity: 1 }] })], next_cursor: null })],
    });
    const list = await t.lots.list('active');
    expect(list).toHaveLength(2);
    expect(list[0]).toEqual({
      id: LOT_ID, name: 'Круасан з маслом', base_price_minor: 4500, regular_price_minor: null, quantity: 5, unit: 'pcs',
      pickup_from: '2026-12-11T17:00:00.000Z', pickup_to: '2026-12-11T19:00:00.000Z', status: 'active', is_bundle: false,
      allergens: ['gluten', 'milk'], version: 1, photo: null,
    });
    expect(list[1]).toMatchObject({ unit: 'sets', is_bundle: true, bundle_items: [{ name: 'Кава', quantity: 1 }, { name: 'Круасан', quantity: 1 }] });
    expect(t.requests()[0].headers.Authorization).toBe('Bearer access-1');
  });

  it('звичайна ціна й фото позиції меню приходять із сервера; старий сервер без полів — як раніше', async () => {
    const t = await setup({
      'GET /v1/venue/lots?status=active&limit=100': [
        json(200, {
          items: [
            venueLot({ status: 'active', regular_price_minor: 9000, photo_url: 'https://img.example.com/croissant.jpg' }),
            venueLot({ id: 'lot-2', status: 'active' }),
          ],
          next_cursor: null,
        }),
      ],
    });
    const [fromMenu, old] = await t.lots.list('active');
    expect(fromMenu).toMatchObject({ regular_price_minor: 9000, photo: 'https://img.example.com/croissant.jpg' });
    expect(old).toMatchObject({ regular_price_minor: null, photo: null });
  });

  it('сюрприз із бекенду стає лотом-сюрпризом застосунку, звичайний — ні (TC-14.1)', async () => {
    const t = await setup({
      'GET /v1/venue/lots?status=active&limit=100': [
        json(200, {
          items: [
            venueLot({ id: 'lot-s', status: 'active', name: 'Сюрприз · Випічка', is_surprise: true, surprise_hint: 'Випічка', estimated_value_minor: 10000 }),
            venueLot({ status: 'active', is_surprise: false }),
          ],
          next_cursor: null,
        }),
      ],
    });
    const [surpriseLot, plain] = await t.lots.list('active');
    expect(surpriseLot).toMatchObject({ id: 'lot-s', is_surprise: true });
    expect(plain).not.toHaveProperty('is_surprise');
  });

  it('лічильники вкладок — з повного переліку лотів', async () => {
    const t = await setup({
      'GET /v1/venue/lots?limit=100': [json(200, { items: [venueLot({ status: 'active' }), venueLot({ status: 'draft' }), venueLot({ status: 'draft' }), venueLot({ status: 'withdrawn' })], next_cursor: null })],
    });
    await expect(t.lots.counts()).resolves.toEqual({ draft: 2, active: 1, sold_out: 0, withdrawn: 1 });
  });

  it('нова чернетка: звичайна ціна лота поза меню йде на сервер; фото — окремим запитом, не в тілі', async () => {
    const t = await setup({ 'POST /v1/venue/lots': [json(201, venueLot())] });
    const lot = await t.lots.create({
      name: 'Круасан з маслом', base_price_minor: 4500, regular_price_minor: 9000, quantity: 5, photo: 'file://x.jpg',
      pickup_from: '2026-12-11T17:00:00.000Z', pickup_to: '2026-12-11T19:00:00.000Z', allergens: ['gluten'],
    });
    expect(lot.id).toBe(LOT_ID);
    expect(t.requests()[0]).toMatchObject({
      method: 'POST',
      body: { name: 'Круасан з маслом', base_price_minor: 4500, regular_price_minor: 9000, quantity: 5, pickup_from: '2026-12-11T17:00:00.000Z', pickup_to: '2026-12-11T19:00:00.000Z', allergens: ['gluten'] },
    });
    expect(t.requests()[0].body).not.toHaveProperty('photo');
  });

  it('відкрити, змінити (з версією) й опублікувати', async () => {
    const t = await setup({
      [`GET /v1/venue/lots/${LOT_ID}`]: [json(200, venueLot())],
      [`PATCH /v1/venue/lots/${LOT_ID}`]: [json(200, venueLot({ quantity: 3, version: 2 }))],
      [`POST /v1/venue/lots/${LOT_ID}/publish`]: [json(200, venueLot({ status: 'active', version: 3 }))],
    });
    await expect(t.lots.get(LOT_ID)).resolves.toMatchObject({ id: LOT_ID, version: 1 });
    await expect(t.lots.update(LOT_ID, { version: 1, quantity: 3 })).resolves.toMatchObject({ quantity: 3, version: 2 });
    expect(t.requests()[1]).toMatchObject({ method: 'PATCH', body: { version: 1, quantity: 3 } });
    await expect(t.lots.publish(LOT_ID)).resolves.toMatchObject({ status: 'active' });
  });

  it('«Скасувати» після публікації повертає лот у чернетки (unpublish)', async () => {
    const t = await setup({ [`POST /v1/venue/lots/${LOT_ID}/unpublish`]: [json(200, venueLot({ status: 'draft' }))] });
    await t.lots.unpublish(LOT_ID);
    expect(t.requests()[0]).toMatchObject({ method: 'POST', url: `${BASE}/v1/venue/lots/${LOT_ID}/unpublish` });
  });

  it('лот уже купують — окрема помилка LOT_HAS_ORDERS', async () => {
    const t = await setup({ [`POST /v1/venue/lots/${LOT_ID}/unpublish`]: [json(409, { code: 'LOT_HAS_ORDERS', message: 'x' })] });
    const err = await t.lots.unpublish(LOT_ID).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(LotError);
    expect(err).toMatchObject({ code: 'LOT_HAS_ORDERS' });
  });

  it.each([
    ['409 VERSION_CONFLICT', json(409, { code: 'VERSION_CONFLICT', message: 'x', details: { expected: 1, actual: 2 } }), 'VERSION_CONFLICT'],
    ['409 INVALID_STATE_TRANSITION', json(409, { code: 'INVALID_STATE_TRANSITION', message: 'x' }), 'INVALID_STATE'],
    ['404', json(404, { code: 'NOT_FOUND', message: 'x' }), 'NOT_FOUND'],
    ['400 — сервер не прийняв дані', json(400, { code: 'VALIDATION_ERROR', message: 'x' }), 'VALIDATION'],
    ['403 — немає доступу', json(403, { code: 'FORBIDDEN', message: 'x' }), 'FORBIDDEN'],
    ['немає звʼязку', 'offline' as const, 'NETWORK'],
    ['збій сервера', json(500, { code: 'INTERNAL_ERROR', message: 'x' }), 'NETWORK'],
  ])('помилка зміни: %s', async (_name, reply, code) => {
    const t = await setup({ [`PATCH /v1/venue/lots/${LOT_ID}`]: [reply] });
    const err = await t.lots.update(LOT_ID, { version: 1, name: 'Новa назва' }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(LotError);
    expect(err).toMatchObject({ code });
  });
});

describe('видача через бекенд', () => {
  it('перегляд за кодом: photo_url → photo', async () => {
    const t = await setup({ 'POST /v1/venue/redemptions/lookup': [json(200, preview({ photo_url: 'https://x/p.jpg' }))] });
    const order = await t.pickup.lookup({ confirmation_code: 'K7Q-4M2' });
    expect(order).toMatchObject({ confirmation_code: 'K7Q-4M2', photo: 'https://x/p.jpg', total_minor: 13800 });
    expect(order).not.toHaveProperty('photo_url');
    expect(t.requests()[0].body).toEqual({ confirmation_code: 'K7Q-4M2' });
  });

  it('видача за QR; пізня — з allow_late', async () => {
    const done = { order_id: 'o1', confirmation_code: 'K7Q-4M2', lot_name: 'Сет', quantity: 2, redeemed_at: '2026-12-11T18:00:00.000Z', late: false };
    const t = await setup({ 'POST /v1/venue/redemptions': [json(200, done)] });
    await expect(t.pickup.redeem({ token: 'a'.repeat(43) })).resolves.toEqual(done);
    expect(t.requests()[0].body).toEqual({ token: 'a'.repeat(43) });
    await t.pickup.redeem({ confirmation_code: 'K7Q-4M2' }, { allowLate: true });
    expect(t.requests()[1].body).toEqual({ confirmation_code: 'K7Q-4M2', allow_late: true });
  });

  it('видача несе ключ дії client_action_id (PRD 8, TC-12.1)', async () => {
    const done = { order_id: 'o1', confirmation_code: 'K7Q-4M2', lot_name: 'Сет', quantity: 2, redeemed_at: '2026-12-11T18:00:00.000Z', late: false };
    const t = await setup({ 'POST /v1/venue/redemptions': [json(200, done)] });
    await t.pickup.redeem({ confirmation_code: 'K7Q-4M2' }, { clientActionId: '6f1c2b1e-7a43-4f7e-9a51-2a8f0e6b9c10', orderId: 'o1' });
    expect(t.requests()[0].body).toEqual({ confirmation_code: 'K7Q-4M2', client_action_id: '6f1c2b1e-7a43-4f7e-9a51-2a8f0e6b9c10', order_id: 'o1' });
  });

  it.each([
    ['404', json(404, { code: 'TOKEN_NOT_FOUND', message: 'x' }), { code: 'TOKEN_NOT_FOUND', redeemedAt: null }],
    ['409', json(409, { code: 'TOKEN_ALREADY_USED', message: 'x', details: { redeemed_at: '2026-12-11T17:41:07.000Z' } }), { code: 'TOKEN_ALREADY_USED', redeemedAt: '2026-12-11T17:41:07.000Z' }],
    ['410', json(410, { code: 'TOKEN_EXPIRED', message: 'x' }), { code: 'TOKEN_EXPIRED' }],
    ['429', json(429, { code: 'RATE_LIMITED', message: 'x' }), { code: 'RATE_LIMITED' }],
    ['429 без коду', json(429), { code: 'RATE_LIMITED' }],
    ['немає звʼязку', 'offline' as const, { code: 'NETWORK' }],
    ['503', json(503, { code: 'SERVICE_UNAVAILABLE', message: 'x' }), { code: 'NETWORK' }],
  ])('помилка видачі: %s', async (_name, reply, expected) => {
    const t = await setup({ 'POST /v1/venue/redemptions': [reply] });
    const err = await t.pickup.redeem({ confirmation_code: 'K7Q-4M2' }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(PickupError);
    expect(err).toMatchObject(expected);
  });
});

describe('персонал через бекенд', () => {
  it('перелік (з фільтром і без), новий касир, зміна, знеособлення', async () => {
    const t = await setup({
      'GET /v1/venue/staff': [json(200, { items: [staff()] })],
      'GET /v1/venue/staff?is_active=true': [json(200, { items: [staff()] })],
      'POST /v1/venue/staff': [json(201, staff())],
      [`PATCH /v1/venue/staff/${STAFF_ID}`]: [json(200, staff({ is_active: false }))],
      [`POST /v1/venue/staff/${STAFF_ID}/anonymize`]: [json(204)],
    });
    await expect(t.staff.list()).resolves.toEqual([staff()]);
    await expect(t.staff.list({ is_active: true })).resolves.toHaveLength(1);
    const input = { display_name: 'Іван Петренко', login: 'cashier.ivan', password: 'correct-horse-battery' };
    await expect(t.staff.create(input)).resolves.toEqual(staff());
    expect(t.requests()[2].body).toEqual(input);
    await expect(t.staff.update(STAFF_ID, { is_active: false })).resolves.toMatchObject({ is_active: false });
    expect(t.requests()[3]).toMatchObject({ method: 'PATCH', body: { is_active: false } });
    await expect(t.staff.anonymize(STAFF_ID)).resolves.toBeUndefined();
  });

  it.each([
    ['409 LOGIN_TAKEN', json(409, { code: 'LOGIN_TAKEN', message: 'x' }), 'LOGIN_TAKEN'],
    ['400', json(400, { code: 'VALIDATION_ERROR', message: 'x' }), 'VALIDATION'],
    ['404', json(404, { code: 'NOT_FOUND', message: 'x' }), 'NOT_FOUND'],
    ['403 — немає доступу', json(403, { code: 'FORBIDDEN', message: 'x' }), 'FORBIDDEN'],
    ['немає звʼязку', 'offline' as const, 'NETWORK'],
  ])('помилка створення: %s', async (_name, reply, code) => {
    const t = await setup({ 'POST /v1/venue/staff': [reply] });
    const err = await t.staff.create({ display_name: 'Іван', login: 'cashier.ivan', password: 'correct-horse-battery' }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(StaffError);
    expect(err).toMatchObject({ code });
  });
});

describe('меню через бекенд', () => {
  it('категорії й позиції; позиція з сервера — додана вручну, фото за адресою', async () => {
    const t = await setup({
      'GET /v1/venue/categories': [json(200, { items: [{ id: CATEGORY_ID, name: 'Випічка' }] })],
      'GET /v1/venue/menu-items': [json(200, { items: [menuItem(), menuItem({ id: 'item-2', photo_url: 'https://example.com/a.jpg' })] })],
      [`GET /v1/venue/menu-items?category_id=${CATEGORY_ID}`]: [json(200, { items: [] })],
    });
    await expect(t.menu.categories()).resolves.toEqual([{ id: CATEGORY_ID, name: 'Випічка' }]);
    const items = await t.menu.list();
    expect(items[0]).toEqual({
      id: ITEM_ID, name: 'Круасан з мигдалем', category_id: CATEGORY_ID, base_price_minor: 9500, allergens: ['gluten', 'nuts'],
      version: 1, created_at: '2026-12-11T10:00:00.000Z', updated_at: '2026-12-11T10:00:00.000Z', photo: null, source: 'manual',
    });
    expect(items[1].photo).toBe('https://example.com/a.jpg');
    await expect(t.menu.list(CATEGORY_ID)).resolves.toEqual([]);
  });

  it('нова позиція, відкрити й змінити (з версією)', async () => {
    const t = await setup({
      'POST /v1/venue/menu-items': [json(201, menuItem())],
      [`GET /v1/venue/menu-items/${ITEM_ID}`]: [json(200, menuItem())],
      [`PATCH /v1/venue/menu-items/${ITEM_ID}`]: [json(200, menuItem({ base_price_minor: 9900, version: 2 }))],
    });
    await t.menu.create({ name: 'Круасан з мигдалем', category_id: CATEGORY_ID, base_price_minor: 9500, allergens: ['gluten', 'nuts'] });
    expect(t.requests()[0]).toMatchObject({ method: 'POST', body: { name: 'Круасан з мигдалем', category_id: CATEGORY_ID, base_price_minor: 9500, allergens: ['gluten', 'nuts'] } });
    await expect(t.menu.get(ITEM_ID)).resolves.toMatchObject({ id: ITEM_ID, version: 1 });
    await expect(t.menu.update(ITEM_ID, { version: 1, base_price_minor: 9900 })).resolves.toMatchObject({ base_price_minor: 9900, version: 2 });
    expect(t.requests()[2]).toMatchObject({ method: 'PATCH', body: { version: 1, base_price_minor: 9900 } });
  });

  it.each([
    ['409 VERSION_CONFLICT', json(409, { code: 'VERSION_CONFLICT', message: 'x', details: { expected: 1, actual: 2 } }), 'VERSION_CONFLICT'],
    ['404', json(404, { code: 'NOT_FOUND', message: 'x' }), 'NOT_FOUND'],
    ['400 — сервер не прийняв дані', json(400, { code: 'VALIDATION_ERROR', message: 'x' }), 'VALIDATION'],
    ['403 — немає доступу', json(403, { code: 'FORBIDDEN', message: 'x' }), 'FORBIDDEN'],
    ['немає звʼязку', 'offline' as const, 'NETWORK'],
    ['збій сервера', json(500, { code: 'INTERNAL_ERROR', message: 'x' }), 'NETWORK'],
  ])('помилка зміни позиції: %s', async (_name, reply, code) => {
    const t = await setup({ [`PATCH /v1/venue/menu-items/${ITEM_ID}`]: [reply] });
    const err = await t.menu.update(ITEM_ID, { version: 1, name: 'Нова назва' }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(MenuError);
    expect(err).toMatchObject({ code });
  });

  it('помилка завантаження списку — теж MenuError', async () => {
    const t = await setup({ 'GET /v1/venue/categories': [json(403, { code: 'FORBIDDEN', message: 'x' })] });
    await expect(t.menu.categories()).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });
});

describe('категорії меню й видалення через бекенд', () => {
  it('створює, перейменовує й видаляє категорію', async () => {
    const t = await setup({
      'POST /v1/venue/categories': [json(201, { id: CATEGORY_ID, name: 'Сезонне' })],
      [`PATCH /v1/venue/categories/${CATEGORY_ID}`]: [json(200, { id: CATEGORY_ID, name: 'Зимове' })],
      [`DELETE /v1/venue/categories/${CATEGORY_ID}`]: [json(204)],
    });
    await expect(t.menu.createCategory('  Сезонне ')).resolves.toEqual({ id: CATEGORY_ID, name: 'Сезонне' });
    await expect(t.menu.renameCategory(CATEGORY_ID, 'Зимове')).resolves.toEqual({ id: CATEGORY_ID, name: 'Зимове' });
    await expect(t.menu.deleteCategory(CATEGORY_ID)).resolves.toBeUndefined();
    const [create, rename, remove] = t.requests();
    expect(create).toMatchObject({ method: 'POST', body: { name: 'Сезонне' } });
    expect(rename).toMatchObject({ method: 'PATCH', body: { name: 'Зимове' } });
    expect(remove).toMatchObject({ method: 'DELETE' });
  });

  it.each([
    ['назва вже є', `POST /v1/venue/categories`, json(409, { code: 'CATEGORY_NAME_TAKEN', message: 'x' }), 'CATEGORY_NAME_TAKEN'],
    ['категорія не порожня', `DELETE /v1/venue/categories/${CATEGORY_ID}`, json(409, { code: 'CATEGORY_NOT_EMPTY', message: 'x' }), 'CATEGORY_NOT_EMPTY'],
  ])('помилка категорії: %s', async (_name, route, reply, code) => {
    const t = await setup({ [route]: [reply] });
    const call = route.startsWith('POST') ? t.menu.createCategory('Напої') : t.menu.deleteCategory(CATEGORY_ID);
    await expect(call).rejects.toMatchObject({ code });
  });

  it('видаляє позицію меню', async () => {
    const t = await setup({ [`DELETE /v1/venue/menu-items/${ITEM_ID}`]: [json(204)] });
    await expect(t.menu.remove(ITEM_ID)).resolves.toBeUndefined();
    expect(t.requests()[0]).toMatchObject({ method: 'DELETE' });
  });

  it('видаляє чернетку лота; опублікований — LOT_NOT_DRAFT', async () => {
    const ok = await setup({ [`DELETE /v1/venue/lots/${LOT_ID}`]: [json(204)] });
    await expect(ok.lots.remove(LOT_ID)).resolves.toBeUndefined();
    const busy = await setup({ [`DELETE /v1/venue/lots/${LOT_ID}`]: [json(409, { code: 'LOT_NOT_DRAFT', message: 'x' })] });
    await expect(busy.lots.remove(LOT_ID)).rejects.toMatchObject({ code: 'LOT_NOT_DRAFT' });
    const offline = await setup({ [`DELETE /v1/venue/lots/${LOT_ID}`]: ['offline'] });
    await expect(offline.lots.remove(LOT_ID)).rejects.toMatchObject({ code: 'NETWORK' });
  });
});
