/**
 * Тестові дані застосунку ↔ опис API (`docs/api/openapi.yaml`).
 * Заглушка має віддавати дані тієї ж форми, що й сервер: ті самі поля, типи й коди помилок.
 * Якщо тест упав — або заглушка розійшлася з API, або опис API змінився: виправте одне з двох.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { load } from 'js-yaml';
import { ME_ADMIN, tokenPair } from '../__fixtures__/fakeApi';
import { addDays, isoDate } from '../analytics';
import type { AuthErrorCode } from '../auth';
import type { MenuErrorCode, MenuItemInput, MenuItemPatch } from '../menu';
import { FIXTURE_CATEGORIES, FIXTURE_LOTS, FIXTURE_MENU, FIXTURE_ORDERS, FIXTURE_STAFF, createMockBackend } from '../mockStore';
import { createMockFiscalService } from '../mockFiscal';
import { createMockPlatformService } from '../mockPlatform';
import type { PickupErrorCode } from '../pickup';
import type { PlatformErrorCode } from '../platform';
import type { CreateCashierRequest, StaffErrorCode, StaffPatch } from '../staff';
import type { LotCreate, LotErrorCode, LotPatch } from '../types';

type Schema = {
  $ref?: string;
  type?: string | string[];
  enum?: unknown[];
  required?: string[];
  properties?: Record<string, Schema>;
  items?: Schema;
  allOf?: Schema[];
  oneOf?: Schema[];
};

const spec = load(readFileSync(join(__dirname, '../../../../../docs/api/openapi.yaml'), 'utf8')) as {
  components: { schemas: Record<string, Schema> };
};

function resolve(schema: Schema): Schema {
  if (schema.$ref) return resolve(spec.components.schemas[schema.$ref.replace('#/components/schemas/', '')]);
  if (schema.allOf) {
    return schema.allOf.map(resolve).reduce<Schema>(
      (acc, part) => ({ ...acc, ...part, required: [...(acc.required ?? []), ...(part.required ?? [])], properties: { ...acc.properties, ...part.properties } }),
      {},
    );
  }
  return schema;
}

const schemaOf = (name: string) => resolve({ $ref: `#/components/schemas/${name}` });

function typeOf(value: unknown): string {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  if (typeof value === 'number') return Number.isInteger(value) ? 'integer' : 'number';
  return typeof value;
}

/** Перевіряє обовʼязкові поля, типи й переліки (без форматів на кшталт uuid). Повертає список розбіжностей. */
function mismatches(value: unknown, raw: Schema, path = '', options: { partial?: boolean } = {}): string[] {
  const schema = resolve(raw);
  const problems: string[] = [];
  if (schema.type) {
    const allowed = Array.isArray(schema.type) ? schema.type : [schema.type];
    const actual = typeOf(value);
    if (!allowed.includes(actual) && !(actual === 'integer' && allowed.includes('number'))) {
      return [`${path || '(обʼєкт)'}: тип ${actual}, а в API ${allowed.join(' | ')}`];
    }
  }
  if (schema.enum && !schema.enum.includes(value)) problems.push(`${path}: значення ${JSON.stringify(value)} не з переліку API`);
  if (typeOf(value) === 'object' && schema.properties) {
    const obj = value as Record<string, unknown>;
    if (!options.partial) {
      for (const key of schema.required ?? []) if (!(key in obj)) problems.push(`${path}.${key}: немає обовʼязкового поля`);
    }
    for (const [key, v] of Object.entries(obj)) {
      const sub = schema.properties[key];
      if (sub && v !== undefined) problems.push(...mismatches(v, sub, `${path}.${key}`));
    }
  }
  if (Array.isArray(value) && schema.items) value.forEach((item, i) => problems.push(...mismatches(item, schema.items!, `${path}[${i}]`)));
  return problems;
}

/** Поля обʼєкта застосунку, яких немає в схемі API (крім свідомо дозволених). */
function extraKeys(value: object, schemaName: string, allowed: string[] = []): string[] {
  const props = schemaOf(schemaName).properties ?? {};
  return Object.keys(value).filter((k) => !(k in props) && !allowed.includes(k));
}

/** Не рядок у полі фото — вбудоване тестове фото заглушки (`require`); в API на цьому місці адреса картинки. */
const photoToUrl = (photo: unknown) => (photo === null || typeof photo === 'string' ? photo : 'https://example.com/photo.jpg');

const API_ERROR_CODES = schemaOf('Error').properties!.code.enum as string[];

describe('заглушка ↔ docs/api/openapi.yaml', () => {
  const backend = () => createMockBackend({ delayMs: 0 });

  it('вхід: пара токенів і профіль у тестах клієнта мають форму TokenPair і Me', () => {
    expect(mismatches(tokenPair(1), schemaOf('TokenPair'))).toEqual([]);
    expect(mismatches(ME_ADMIN, schemaOf('Me'))).toEqual([]);
  });

  it('профіль заглушки (Me) і підсумок дня (TodaySummary)', async () => {
    const b = backend();
    const me = await b.profile.me('cashier.olena');
    const apiMe = { staff: me.staff, venue: { id: me.venue.id, name: me.venue.name, photo_url: photoToUrl(me.venue.photo), timezone: me.venue.timezone } };
    expect(mismatches(apiMe, schemaOf('Me'))).toEqual([]);
    expect(mismatches(await b.profile.today(), schemaOf('TodaySummary'))).toEqual([]);
  });

  it('видача: перегляд замовлення (OrderPreview) і видача (Redemption)', async () => {
    const pickup = backend().pickup;
    const ref = { confirmation_code: FIXTURE_ORDERS.awaiting.code };
    expect(mismatches(ref, schemaOf('RedemptionLookupRequest'))).toEqual([]);
    const { photo, ...preview } = await pickup.lookup(ref);
    const apiPreview = { ...preview, photo_url: photoToUrl(photo) };
    expect(mismatches(apiPreview, schemaOf('OrderPreview'))).toEqual([]);
    expect(extraKeys(apiPreview, 'OrderPreview')).toEqual([]);
    const redemption = await pickup.redeem(ref);
    expect(mismatches(redemption, schemaOf('Redemption'))).toEqual([]);
    expect(extraKeys(redemption, 'Redemption')).toEqual([]);
  });

  it('замовлення для персоналу (VenueOrder) — та сама форма, без коду й токена', async () => {
    const orders = backend().orders;
    const [first] = await orders.list();
    const { photo, ...rest } = first;
    const apiOrder = { ...rest, photo_url: photoToUrl(photo) };
    expect(mismatches(apiOrder, schemaOf('VenueOrder'))).toEqual([]);
    expect(extraKeys(apiOrder, 'VenueOrder')).toEqual([]);
  });

  it('персонал: тестові облікові записи й новий касир мають форму Staff', async () => {
    for (const s of FIXTURE_STAFF) {
      expect(mismatches(s, schemaOf('Staff'))).toEqual([]);
      expect(extraKeys(s, 'Staff')).toEqual([]);
    }
    const form: CreateCashierRequest = { display_name: 'Тест Касир', login: 'cashier.test', password: 'correct-horse-battery' };
    expect(mismatches(form, schemaOf('CreateCashierRequest'))).toEqual([]);
    expect(extraKeys(form, 'CreateCashierRequest')).toEqual([]);
    const created = await backend().staff.create(form);
    expect(mismatches(created, schemaOf('Staff'))).toEqual([]);
    const patch: Required<StaffPatch> = { is_active: false, display_name: 'Нове імʼя' };
    expect(mismatches(patch, schemaOf('Staff'), '', { partial: true })).toEqual([]);
  });

  it('лоти: спільні з VenueLot поля мають ті самі типи; поля лише для екрана — у списку дозволених', () => {
    // Поля, яких немає в API: одиниця й звичайна ціна — для показу на екрані, примітка — для чернеток.
    const SCREEN_ONLY = ['unit', 'regular_price_minor', 'photo', 'note'];
    for (const lot of FIXTURE_LOTS) {
      expect(mismatches(lot, schemaOf('VenueLot'), '', { partial: true })).toEqual([]);
      // Обовʼязкові в VenueLot поля, які читають екрани: сервер віддає їх завжди, заглушка — теж.
      expect([lot.id, typeof lot.pickup_from, typeof lot.below_cost]).toEqual([lot.id, 'string', 'boolean']);
      if (lot.is_bundle) expect([lot.id, lot.bundle_items?.length ?? 0]).not.toEqual([lot.id, 0]);
      expect(extraKeys(lot, 'VenueLot', SCREEN_ONLY)).toEqual([]);
    }
  });

  it('лоти: запити створення й зміни мають поля CreateLotRequest і UpdateLotRequest', () => {
    const create: Required<LotCreate> = {
      name: 'Круасан',
      base_price_minor: 4500,
      regular_price_minor: 9500,
      quantity: 2,
      pickup_from: '2026-11-15T18:00:00+02:00',
      pickup_to: '2026-11-15T21:00:00+02:00',
      allergens: ['gluten'],
      bundle_items: [{ name: 'Кава', quantity: 1 }],
      photo: null,
    };
    expect(mismatches(create, schemaOf('CreateLotRequest'), '', { partial: true })).toEqual([]);
    // Фото в API береться з позиції меню (`menu_item_id`); `regular_price_minor` API приймає для набору (PRD 6).
    expect(extraKeys(create, 'CreateLotRequest', ['photo'])).toEqual([]);
    const patch: Required<LotPatch> = { version: 1, name: 'Круасан', base_price_minor: 4000, quantity: 1, pickup_from: '2026-11-15T18:00:00+02:00', pickup_to: '2026-11-15T21:00:00+02:00', allergens: [], closing_discount: false };
    expect(mismatches(patch, schemaOf('UpdateLotRequest'))).toEqual([]);
    expect(extraKeys(patch, 'UpdateLotRequest')).toEqual([]);
  });

  it('меню: категорії й позиції заглушки мають форму Category і MenuItem, запити — MenuItemInput і MenuItemPatch', () => {
    for (const cat of FIXTURE_CATEGORIES) expect(mismatches(cat, schemaOf('Category'))).toEqual([]);
    for (const { photo, ...item } of FIXTURE_MENU) {
      // `external_id` (ідентифікатор у касі) заглушка ще не моделює — застосунку він не потрібен.
      const apiItem = { ...item, external_id: null, photo_url: photoToUrl(photo) };
      expect(mismatches(apiItem, schemaOf('MenuItem'))).toEqual([]);
      expect(extraKeys(apiItem, 'MenuItem')).toEqual([]);
    }
    const input: Required<MenuItemInput> = { name: 'Круасан', category_id: 'cat-bakery', base_price_minor: 9500, allergens: ['gluten'], cost_price_minor: 3800, discount_percent: 30 };
    expect(mismatches(input, schemaOf('MenuItemInput'))).toEqual([]);
    expect(extraKeys(input, 'MenuItemInput')).toEqual([]);
    const patch: Required<MenuItemPatch> = { version: 1, name: 'Круасан', category_id: 'cat-bakery', base_price_minor: 9500, allergens: [], cost_price_minor: null, discount_percent: null };
    expect(mismatches(patch, schemaOf('MenuItemPatch'))).toEqual([]);
    expect(extraKeys(patch, 'MenuItemPatch')).toEqual([]);
  });

  it('розпізнавання: завдання заглушки (з menu_item_id: null і bundle_suggestion) має форму RecognitionJob', async () => {
    const rec = backend().recognition;
    const { job_id } = await rec.createJob({ uri: 'x', mimeType: 'image/jpeg', fileSize: 1000 });
    let job = await rec.getJob(job_id);
    for (let i = 0; i < 5 && job.status !== 'needs_review'; i++) job = await rec.getJob(job_id);
    expect(job.status).toBe('needs_review');
    expect(mismatches(job, schemaOf('RecognitionJob'))).toEqual([]);
    expect(extraKeys(job, 'RecognitionJob')).toEqual([]);
    for (const it of job.items) {
      expect(mismatches(it, schemaOf('RecognitionItem'))).toEqual([]);
      expect(extraKeys(it, 'RecognitionItem')).toEqual([]);
    }
    expect(job.items.some((it) => it.menu_item_id === null && it.review_status === 'pending_review')).toBe(true);
    expect(job.items.some((it) => typeof it.menu_item_id === 'string')).toBe(true);
    expect(job.bundle_suggestion).toBeTruthy();
    expect(mismatches(job.bundle_suggestion, schemaOf('BundleSuggestion'))).toEqual([]);
    expect(extraKeys(job.bundle_suggestion!, 'BundleSuggestion')).toEqual([]);
    const props = schemaOf('RecognitionJob');
    expect(props.required).not.toContain('bundle_suggestion');
    expect(props.properties!.bundle_suggestion.oneOf).toHaveLength(2);
    expect(schemaOf('RecognitionItem').required).toContain('menu_item_id');
  });

  it('розпізнавання: запит review має поля ReviewRequest, DAILY_LIMIT_REACHED є в error_code, 409 — ITEM_ALREADY_REVIEWED', () => {
    const req = { decision: 'accept', name: 'Булочка', quantity: 2, base_price_minor: 3500 };
    expect(mismatches(req, schemaOf('ReviewRequest'))).toEqual([]);
    expect(extraKeys(req, 'ReviewRequest')).toEqual([]);
    expect(schemaOf('RecognitionJob').properties!.error_code.enum).toContain('DAILY_LIMIT_REACHED');
    expect(API_ERROR_CODES).toContain('ITEM_ALREADY_REVIEWED');
    const raw = readFileSync(join(__dirname, '../../../../../docs/api/openapi.yaml'), 'utf8');
    const reviewOp = raw.slice(raw.indexOf('operationId: reviewRecognitionItem'), raw.indexOf('/v1/venue/lots:'));
    expect(reviewOp).toContain('ITEM_ALREADY_REVIEWED');
    expect(reviewOp).not.toContain('INVALID_STATE_TRANSITION');
  });

  it('оператор платформи: заклади, картка закладу й ключі заглушки мають форму PlatformVenue, PlatformVenueDetail, ApiKey', async () => {
    const platform = createMockPlatformService({ delayMs: 0 });
    // У заглушці фото — вбудоване («mock:…»); в API на цьому місці шлях до фото.
    const apiPhoto = (url: string | null) => (url === null ? null : '/v1/platform/venues/x/photo?v=y');
    for (const v of await platform.listVenues()) {
      const apiVenue = { ...v, photo_url: apiPhoto(v.photo_url) };
      expect(mismatches(apiVenue, schemaOf('PlatformVenue'))).toEqual([]);
      expect(extraKeys(apiVenue, 'PlatformVenue')).toEqual([]);
    }
    const detail = await platform.getVenue('venue-zhyto');
    expect(mismatches({ ...detail, photo_url: apiPhoto(detail.photo_url) }, schemaOf('PlatformVenueDetail'))).toEqual([]);
    for (const k of await platform.listApiKeys()) expect(mismatches(k, schemaOf('ApiKey'))).toEqual([]);
    expect(mismatches(await platform.createApiKey('Новий'), schemaOf('CreatedApiKey'))).toEqual([]);
  });

  it('фіскальні чеки: стан каси заглушки має форму FiscalConnection, запит підключення — FiscalConnectionInput', async () => {
    const fiscal = createMockFiscalService({ delayMs: 0 });
    const off = await fiscal.get();
    const on = await fiscal.connect({ license_key: 'lic-key-123456', pin_code: '1234' });
    for (const conn of [off, on, await fiscal.setEnabled(false)]) {
      expect(mismatches(conn, schemaOf('FiscalConnection'))).toEqual([]);
      expect(extraKeys(conn, 'FiscalConnection')).toEqual([]);
    }
    expect(extraKeys({ license_key: 'x', pin_code: '1', enabled: true }, 'FiscalConnectionInput')).toEqual([]);
  });

  it('аналітика: показники, динаміка, журнал продажів і звіт за зміну заглушки мають форму схем API', async () => {
    const a = backend().analytics;
    const summary = await a.summary('week');
    expect(mismatches(summary, schemaOf('AnalyticsSummary'))).toEqual([]);
    expect(extraKeys(summary, 'AnalyticsSummary')).toEqual([]);
    // Динаміку й журнал застосунок просить за датами дня (YYYY-MM-DD), як і API.
    const to = isoDate(new Date());
    const from = addDays(to, -6);
    const trend = await a.salesTrend(from, to);
    expect(trend.points.length).toBe(7);
    expect(mismatches(trend, schemaOf('SalesTrend'))).toEqual([]);
    expect(extraKeys(trend, 'SalesTrend')).toEqual([]);
    const journal = await a.sales({ from, to });
    expect(journal.items.length).toBeGreaterThan(0);
    const apiJournal = { ...journal, items: journal.items.map((r) => ({ ...r, photo_url: photoToUrl(r.photo_url) })) };
    expect(mismatches(apiJournal, schemaOf('SalesJournal'))).toEqual([]);
    expect(extraKeys(apiJournal, 'SalesJournal')).toEqual([]);
    for (const r of apiJournal.items) expect(extraKeys(r, 'SaleRecord')).toEqual([]);
    const report = await a.shiftReport();
    expect(report.items.length).toBeGreaterThan(0);
    const apiReport = { ...report, items: report.items.map((i) => ({ ...i, photo_url: photoToUrl(i.photo_url) })) };
    expect(mismatches(apiReport, schemaOf('ShiftReport'))).toEqual([]);
    expect(extraKeys(apiReport, 'ShiftReport')).toEqual([]);
    expect(extraKeys(report.totals, 'ShiftCounts')).toEqual([]);
    for (const i of apiReport.items) expect(extraKeys(i, 'ShiftReportItem')).toEqual([]);
  });

  it('файл для бухгалтера (CSV): колонки заглушки — ті, що описані в API (з «Сюрприз»)', async () => {
    const raw = readFileSync(join(__dirname, '../../../../../docs/api/openapi.yaml'), 'utf8');
    const documented = /Колонки: ([^(]+?) \(/.exec(raw)![1].split('; ').map((c) => c.trim());
    const to = isoDate(new Date());
    const csv = await backend().analytics.exportCsv(addDays(to, -6), to);
    const [header, ...rows] = csv.replace(/^\uFEFF/, '').trim().split('\r\n');
    expect(header.split(';')).toEqual(documented);
    for (const row of rows) expect(row.split(';')).toHaveLength(documented.length);
  });

  it('новий лот заглушки має обовʼязкове поле VenueLot below_cost, як і на сервері', async () => {
    const lot = await backend().lots.create({ name: 'Круасан', base_price_minor: 4500, quantity: 1, pickup_to: '2026-11-15T21:00:00+02:00' });
    expect(typeof lot.below_cost).toBe('boolean');
  });

  it('ціни лотів: налаштування заглушки мають форму PricingSettings', async () => {
    const settings = await backend().pricing.get();
    expect(mismatches(settings, schemaOf('PricingSettings'))).toEqual([]);
    expect(extraKeys(settings, 'PricingSettings')).toEqual([]);
  });

  it('каса: підключення й журнал імпорту заглушки мають форму PosConnection і PosImportRun', async () => {
    const pos = backend().pos;
    const connection = await pos.get();
    expect(connection).not.toBeNull();
    expect(mismatches(connection, schemaOf('PosConnection'))).toEqual([]);
    expect(extraKeys(connection!, 'PosConnection')).toEqual([]);
    const runs = await pos.listImports();
    expect(runs.length).toBeGreaterThan(0);
    for (const run of runs) {
      expect(mismatches(run, schemaOf('PosImportRun'))).toEqual([]);
      expect(extraKeys(run, 'PosImportRun')).toEqual([]);
    }
  });

  it('лот-сюрприз: підказка (SurpriseQuote) і створений сюрприз (VenueLot) заглушки мають поля API', async () => {
    const lots = backend().lots;
    const ids = FIXTURE_MENU.slice(0, 2).map((m) => m.id);
    const quote = await lots.quoteSurprise(ids);
    expect(mismatches(quote, schemaOf('SurpriseQuote'))).toEqual([]);
    expect(extraKeys(quote, 'SurpriseQuote')).toEqual([]);
    const input = { surprise_hint: 'Випічка', menu_item_ids: ids, quantity: 2, pickup_from: '2026-11-15T18:00:00+02:00', pickup_to: '2026-11-15T21:00:00+02:00' };
    // Клієнт API додає `is_surprise: true` (api/data.ts → createSurprise).
    expect(mismatches({ is_surprise: true, ...input }, schemaOf('CreateSurpriseRequest'))).toEqual([]);
    expect(extraKeys(input, 'CreateSurpriseRequest')).toEqual([]);
    const { photo, ...lot } = await lots.createSurprise(input);
    const apiLot = { ...lot, photo_url: photoToUrl(photo) };
    expect(mismatches(apiLot, schemaOf('VenueLot'), '', { partial: true })).toEqual([]);
    expect(extraKeys(apiLot, 'VenueLot', ['unit', 'regular_price_minor', 'note'])).toEqual([]);
  });

  it('коди помилок застосунку, що приходять із сервера, є в переліку Error.code', () => {
    // Record змушує додати сюди кожен новий код: тоді тест звірить його з API. OFFLINE_* — лише застосунок (PRD 8).
    const pickup: Record<Exclude<PickupErrorCode, 'NETWORK' | 'OFFLINE_NO_DATA' | 'OFFLINE_AMBIGUOUS'>, true> = { TOKEN_NOT_FOUND: true, TOKEN_ALREADY_USED: true, TOKEN_EXPIRED: true, ORDER_REFUNDED: true, RATE_LIMITED: true };
    const auth: Record<Exclude<AuthErrorCode, 'NETWORK' | 'TOO_MANY_REQUESTS'>, true> = { INVALID_CREDENTIALS: true, ACCOUNT_LOCKED: true };
    // VALIDATION і NOT_FOUND застосунок визначає за статусом (400/404), а не за кодом, тож їх тут немає.
    const staff: Record<Exclude<StaffErrorCode, 'NETWORK' | 'VALIDATION' | 'NOT_FOUND'>, true> = { LOGIN_TAKEN: true, FORBIDDEN: true };
    const lots: Record<Exclude<LotErrorCode, 'NETWORK' | 'NOT_FOUND' | 'INVALID_STATE' | 'VALIDATION'>, true> = { VERSION_CONFLICT: true, FORBIDDEN: true, LOT_HAS_ORDERS: true, INVALID_IMAGE: true, IMAGE_TOO_LARGE: true, LOT_NOT_DRAFT: true };
    // READ_ONLY — лише заглушка (позиції з каси); каси на сервері ще немає.
    const menu: Record<Exclude<MenuErrorCode, 'NETWORK' | 'NOT_FOUND' | 'VALIDATION' | 'READ_ONLY'>, true> = { VERSION_CONFLICT: true, FORBIDDEN: true, CATEGORY_NAME_TAKEN: true, CATEGORY_NOT_EMPTY: true };
    const platform: Record<Exclude<PlatformErrorCode, 'NETWORK' | 'NOT_FOUND' | 'VALIDATION' | 'FORBIDDEN'>, true> = {
      LOGIN_TAKEN: true,
      VERSION_CONFLICT: true,
      API_KEY_LIMIT_REACHED: true,
      INVALID_IMAGE: true,
      IMAGE_TOO_LARGE: true,
      LAST_ACTIVE_ADMIN: true,
    };
    const codes = [...Object.keys(pickup), ...Object.keys(auth), ...Object.keys(staff), ...Object.keys(lots), ...Object.keys(menu), ...Object.keys(platform)];
    expect(codes.filter((c) => !API_ERROR_CODES.includes(c))).toEqual([]);
  });
});
