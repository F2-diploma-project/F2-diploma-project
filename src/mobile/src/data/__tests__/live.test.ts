/**
 * @jest-environment node
 *
 * Застосунок ↔ справжній бекенд: ті самі сервіси, що й у режимі сервера, проти запущеного API.
 * Кожну відповідь, уже розібрану клієнтом, порівнюємо з тим, що для того ж виклику віддає заглушка:
 * ті самі поля, ті самі типи. Якщо тест упав — екран, перевірений на заглушці, на сервері побачить інше.
 *
 * Запускається лише вручну (у CI немає бекенду):
 *   LIVE_API_URL=http://localhost:3000 LIVE_PASSWORD=<пароль seed:dev> npx jest live
 * Потрібно: `npm run migrate && npm run seed:dev`, оператор `operator.ira` з тим самим паролем
 * (`OPERATOR_PASSWORD=… npm run operator:create -- --login operator.ira --name "Ірина Мельник"`), API і Worker.
 * Для каси — `npm run fake-poster` і LIVE_POSTER_TOKEN (ключ, який він друкує); без нього касу пропускаємо.
 * Тест створює дані (лоти, касира, ключ API, замовлення) — запускайте на локальній базі, не на сервері захисту.
 */
import { randomUUID } from 'node:crypto';
import { request as httpRequest } from 'node:http';
import { createApiClient, type ApiClient, type FetchFn } from '../api/client';
import { createApiAnalyticsService, createApiLotsService, createApiMenuService, createApiOrdersService, createApiPickupService, createApiPricingService, createApiStaffService } from '../api/data';
import { createApiPlatformService } from '../api/platform';
import { createApiPosService } from '../api/pos';
import { createApiAuthService, createApiProfileService } from '../api/services';
import { createMemoryStorage } from '../api/storage';
import { addDays, isoDate } from '../analytics';
import { createMockBackend } from '../mockStore';
import { createMockPlatformService } from '../mockPlatform';
import { PickupError } from '../pickup';

const BASE = process.env.LIVE_API_URL?.replace(/\/+$/, '');
const PASSWORD = process.env.LIVE_PASSWORD ?? '';
const POSTER_TOKEN = process.env.LIVE_POSTER_TOKEN;
const live = BASE ? describe : describe.skip;

function typeOf(value: unknown): string {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  return typeof value;
}

/** Поля й типи обʼєкта: `шлях → тип`; для масивів — поля всіх елементів (`[]`). */
function shape(value: unknown, path = '', out: Record<string, Set<string>> = {}): Record<string, Set<string>> {
  (out[path || '.'] ??= new Set()).add(typeOf(value));
  if (Array.isArray(value)) value.forEach((v) => shape(v, `${path}[]`, out));
  else if (typeOf(value) === 'object') for (const [k, v] of Object.entries(value as object)) if (v !== undefined) shape(v, `${path}.${k}`, out);
  return out;
}

/**
 * Розбіжності форми: поле є лише з одного боку або має тип, якого інший бік не дає ніколи.
 * `null` проти будь-якого типу не рахуємо (порожнє значення — нормальний стан даних, екрани його обробляють);
 * фото — адреса на сервері, вбудоване зображення в заглушці. `allowed` — свідомі відмінності з поясненням у виклику.
 */
function shapeDiff(apiValue: unknown, mockValue: unknown, allowed: string[] = []): string[] {
  const a = shape(apiValue);
  const m = shape(mockValue);
  const skip = (p: string) => allowed.some((x) => p === x || p.startsWith(`${x}.`) || p.startsWith(`${x}[]`));
  const problems: string[] = [];
  for (const p of new Set([...Object.keys(a), ...Object.keys(m)])) {
    if (skip(p) || /\.photo(_url)?$/.test(p) || /\.photo(_url)?\./.test(p)) continue;
    if (!a[p] || !m[p]) {
      // Поле, яке має лише порожнє значення (null), — те саме, що його немає.
      if ([...(a[p] ?? m[p])].every((t) => t === 'null')) continue;
      // Елементи масиву, порожнього з іншого боку (напр. продажів за тиждень ще немає), не порівнюються.
      const arr = p.slice(0, p.indexOf('[]') + 2);
      if (p.includes('[]') && (!a[arr] || !m[arr])) continue;
      // Поле, якого бік не має, бо всі його значення — null/порожні масиви, — не розбіжність.
      const parent = p.replace(/(\.[^.[\]]+|\[\])$/, '') || '.';
      if ((a[parent] && !a[p] && [...(a[parent] ?? [])].every((t) => t === 'null')) || (m[parent] && !m[p] && [...(m[parent] ?? [])].every((t) => t === 'null'))) continue;
      if (!a[p] && !a[parent]) continue;
      if (!m[p] && !m[parent]) continue;
      problems.push(`${p}: ${a[p] ? 'лише на сервері' : 'лише в заглушці'}`);
      continue;
    }
    const at = [...a[p]].filter((t) => t !== 'null');
    const mt = [...m[p]].filter((t) => t !== 'null');
    if (at.length && mt.length && !at.some((t) => mt.includes(t))) problems.push(`${p}: сервер ${at.join('|')}, заглушка ${mt.join('|')}`);
  }
  return problems.sort();
}

/** Справжній запит через node:http: у тестах застосунку глобальний `fetch` підмінено заглушкою jest-expo. */
const nodeFetch: FetchFn = (url, init = {}) =>
  new Promise((resolve, reject) => {
    const req = httpRequest(url, { method: init.method ?? 'GET', headers: init.headers as Record<string, string> }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        const status = res.statusCode ?? 0;
        resolve({ ok: status >= 200 && status < 300, status, text: async () => text, json: async () => JSON.parse(text) } as Response);
      });
    });
    req.on('error', reject);
    if (typeof init.body === 'string') req.write(init.body);
    req.end();
  });

async function signIn(login: string) {
  const storage = createMemoryStorage();
  const client = createApiClient({ baseUrl: BASE!, storage, fetchFn: nodeFetch });
  const session = await createApiAuthService(client, storage).login(login, PASSWORD);
  return { client, session };
}

async function b2c(path: string, key: string, body?: unknown) {
  const res = await nodeFetch(`${BASE}${path}`, { method: body ? 'POST' : 'GET', headers: { 'X-API-Key': key, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  if (!res.ok) throw new Error(`${path}: ${res.status} ${await res.text()}`);
  return res.json() as Promise<Record<string, unknown>>;
}

live('застосунок ↔ справжній бекенд (LIVE_API_URL)', () => {
  jest.setTimeout(60_000);
  const mock = createMockBackend({ delayMs: 0 });
  let admin: ApiClient;
  let cashier: ApiClient;
  let operator: ApiClient;
  let activeLotId = '';
  let activeLotPrice = 0;

  beforeAll(async () => {
    const a = await signIn('admin.maria');
    const c = await signIn('cashier.olena');
    const o = await signIn('operator.ira');
    expect([a.session.role, c.session.role, o.session.role]).toEqual(['admin', 'cashier', 'operator']);
    [admin, cashier, operator] = [a.client, c.client, o.client];
  });

  it('профіль і підсумок дня', async () => {
    const api = createApiProfileService(cashier);
    expect(shapeDiff(await api.me('cashier.olena'), await mock.profile.me('cashier.olena'))).toEqual([]);
    expect(shapeDiff(await api.today(), await mock.profile.today())).toEqual([]);
  });

  it('меню: категорії й позиції (адміністратор бачить собівартість і знижку)', async () => {
    const api = createApiMenuService(admin);
    expect(shapeDiff(await api.categories(), await mock.menu.categories())).toEqual([]);
    expect(shapeDiff(await api.list(), await mock.menu.list())).toEqual([]);
  });

  it('ціни лотів', async () => {
    const api = createApiPricingService(admin);
    const settings = await api.get();
    expect(shapeDiff(settings, await mock.pricing.get())).toEqual([]);
    expect(shapeDiff(await api.update({ lot_discount_percent: settings.lot_discount_percent }), await mock.pricing.get())).toEqual([]);
  });

  it('лоти: чернетка → зміна → публікація → список', async () => {
    const api = createApiLotsService(admin);
    const from = new Date(Date.now() - 60_000).toISOString();
    const to = new Date(Date.now() + 3 * 3_600_000).toISOString();
    const draft = await api.create({ name: 'Круасан (перевірка)', base_price_minor: 4500, quantity: 3, pickup_from: from, pickup_to: to, allergens: ['gluten'] });
    const mockDraft = await mock.lots.create({ name: 'Круасан (перевірка)', base_price_minor: 4500, regular_price_minor: 9500, quantity: 3, pickup_from: from, pickup_to: to, allergens: ['gluten'] });
    // Звичайної ціни й одиниці в API немає (застосунок показує «без знижки», «шт.»); примітка — лише в заглушці.
    const LOT_SCREEN_ONLY = ['.regular_price_minor', '.note'];
    expect(shapeDiff(draft, mockDraft, LOT_SCREEN_ONLY)).toEqual([]);
    const changed = await api.update(draft.id, { version: draft.version, quantity: 2 });
    expect(changed.quantity).toBe(2);
    const published = await api.publish(draft.id);
    expect(published.status).toBe('active');
    activeLotId = published.id;
    activeLotPrice = published.base_price_minor;
    // Склад набору (`bundle_items`) застосунок кладе лише в набори; на сервері в тесті наборів може не бути.
    expect(shapeDiff(await api.list('active'), await mock.lots.list('active'), ['[].regular_price_minor', '[].note', '[].bundle_items'])).toEqual([]);
    expect(shapeDiff(await api.counts(), await mock.lots.counts())).toEqual([]);
  });

  it('лот-сюрприз: підказка й створення з позицій меню', async () => {
    const api = createApiLotsService(admin);
    const menu = await createApiMenuService(admin).list();
    const ids = menu.slice(0, 2).map((m) => m.id);
    const mockIds = (await mock.menu.list()).slice(0, 2).map((m) => m.id);
    expect(shapeDiff(await api.quoteSurprise(ids), await mock.lots.quoteSurprise(mockIds))).toEqual([]);
    const input = { surprise_hint: 'Випічка', quantity: 1, pickup_from: new Date(Date.now() - 60_000).toISOString(), pickup_to: new Date(Date.now() + 3_600_000).toISOString() };
    const created = await api.createSurprise({ ...input, menu_item_ids: ids });
    const mockCreated = await mock.lots.createSurprise({ ...input, menu_item_ids: mockIds });
    expect(created.is_surprise).toBe(true);
    expect(shapeDiff(created, mockCreated, ['.regular_price_minor', '.note'])).toEqual([]);
  });

  it('персонал: список і новий касир', async () => {
    const api = createApiStaffService(admin);
    expect(shapeDiff(await api.list(), await mock.staff.list())).toEqual([]);
    const login = `cashier.live${Date.now().toString(36)}`;
    const form = { display_name: 'Тест Перевірка', login, password: 'correct-horse-battery-live' };
    expect(shapeDiff(await api.create(form), await mock.staff.create({ ...form, login: `${login}.m` }))).toEqual([]);
  });

  it('видача: замовлення з B2C → касир бачить його, переглядає за кодом і видає', async () => {
    expect(activeLotId).not.toBe('');
    const platform = createApiPlatformService(operator);
    // Ключі попередніх запусків тесту — відкликати, щоб не впертися в ліміт ключів.
    for (const k of await platform.listApiKeys()) if (k.name.startsWith('live-') && !k.revoked_at) await platform.revokeApiKey(k.id);
    const key = await platform.createApiKey(`live-${Date.now()}`);
    let order: Record<string, unknown>;
    try {
      order = await b2c('/v1/orders', key.key, { order_id: randomUUID(), lot_id: activeLotId, quantity: 1, unit_price_minor: activeLotPrice, currency: 'UAH', purchased_at: new Date().toISOString() });
    } finally {
      await platform.revokeApiKey(key.id);
    }
    const code = String(order.confirmation_code);

    const orders = createApiOrdersService(cashier);
    const list = await orders.list();
    expect(list.length).toBeGreaterThan(0);
    expect(shapeDiff(list, await mock.orders.list())).toEqual([]);
    expect(shapeDiff(await orders.get(list[0].order_id), (await mock.orders.list())[0])).toEqual([]);

    const pickup = createApiPickupService(cashier);
    const mockRef = { confirmation_code: 'K7Q-4M2' };
    expect(shapeDiff(await pickup.lookup({ confirmation_code: code }), await mock.pickup.lookup(mockRef))).toEqual([]);
    expect(shapeDiff(await pickup.redeem({ confirmation_code: code }), await mock.pickup.redeem(mockRef))).toEqual([]);
    await expect(pickup.redeem({ confirmation_code: code })).rejects.toEqual(new PickupError('TOKEN_ALREADY_USED'));
    await expect(pickup.lookup({ confirmation_code: 'ZZZ-9Z9' })).rejects.toEqual(new PickupError('TOKEN_NOT_FOUND'));
  });

  it('аналітика: показники, динаміка, журнал, звіт за зміну, CSV', async () => {
    const api = createApiAnalyticsService(admin);
    const to = isoDate(new Date());
    const from = addDays(to, -6);
    expect(shapeDiff(await api.summary('week'), await mock.analytics.summary('week'))).toEqual([]);
    expect(shapeDiff(await api.salesTrend(from, to), await mock.analytics.salesTrend(from, to))).toEqual([]);
    expect(shapeDiff(await api.sales({ from, to }), await mock.analytics.sales({ from, to }))).toEqual([]);
    expect(shapeDiff(await api.shiftReport(), await mock.analytics.shiftReport())).toEqual([]);
    const csv = await api.exportCsv(from, to);
    const mockCsv = await mock.analytics.exportCsv(from, to);
    expect(csv.split('\n')[0].replace(/^\uFEFF/, '')).toBe(mockCsv.split('\n')[0].replace(/^\uFEFF/, ''));
  });

  (POSTER_TOKEN ? it : it.skip)('каса Poster: підключення, журнал імпорту', async () => {
    const api = createApiPosService(admin);
    const mockPos = await mock.pos.get();
    const existing = await api.get();
    const connection = existing ?? (await api.connect({ account: process.env.LIVE_POSTER_ACCOUNT ?? 'cafe-zhyto', token: POSTER_TOKEN! }));
    expect(shapeDiff(connection, mockPos)).toEqual([]);
    expect(shapeDiff(await api.listImports(), await mock.pos.listImports())).toEqual([]);
  });

  it('оператор платформи: заклади, картка закладу, ключі API', async () => {
    const api = createApiPlatformService(operator);
    const mockApi = createMockPlatformService({ delayMs: 0 });
    const venues = await api.listVenues();
    expect(shapeDiff(venues, await mockApi.listVenues())).toEqual([]);
    expect(shapeDiff(await api.getVenue(venues[0].id), await mockApi.getVenue('venue-zhyto'))).toEqual([]);
    expect(shapeDiff(await api.listApiKeys(), await mockApi.listApiKeys())).toEqual([]);
  });
});
