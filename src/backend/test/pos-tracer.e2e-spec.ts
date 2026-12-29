import { Logger } from '@nestjs/common';
import { buildStockWebhook, FakePoster, LEFTOVER_TYPE, POSTER_TYPE, startFakePoster } from './support/fake-poster';
import { leftover } from './support/pos-stock';
import { createTestApp, TestApp } from './support/test-app';
import { FAKE_POSTER_PORT } from './support/test-env';
import { createTestWorker, TestWorker } from './support/test-worker';

const CONNECTION_URL = '/v1/venue/pos-connection';
const ACCOUNT = 'cafe-zhyto';
const TOKEN = '686d9d17e7b4a2f11f3e1f3a9c1c1ea0:9f2b7a4c51d3';

interface ErrorBody {
  code: string;
  message: string;
}
interface MenuItemBody {
  id: string;
  name: string;
  base_price_minor: number;
  source: string;
  external_id: string | null;
}
interface RunRow {
  kind: string;
  trigger: string;
  status: string;
  created: number;
  updated: number;
  error_code: string | null;
  idempotency_key: string;
}

async function waitFor<T>(read: () => Promise<T | undefined>, what: string, timeoutMs = 15000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await read();
    if (value !== undefined) return value;
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

describe('POS tracer: connect with a key -> queue -> menu import -> menu', () => {
  let t: TestApp;
  let poster: FakePoster;
  let venueId: string;
  let adminToken: string;
  let cashierToken: string;

  beforeAll(async () => {
    poster = await startFakePoster(FAKE_POSTER_PORT);
    t = await createTestApp();
  });

  afterAll(async () => {
    await t.close();
    await poster.close();
  });

  beforeEach(async () => {
    await t.reset();
    poster.reset();
    poster.validTokens.add(TOKEN);
    venueId = await t.createVenue();
    await t.createStaff({ venueId, login: 'admin.maria', role: 'admin' });
    await t.createStaff({ venueId, login: 'cashier.olena', role: 'cashier' });
    adminToken = (await t.login('admin.maria')).access_token;
    cashierToken = (await t.login('cashier.olena')).access_token;
  });

  const bearer = (token: string): [string, string] => ['Authorization', `Bearer ${token}`];
  const connect = (body: Record<string, unknown> = { account: ACCOUNT, token: TOKEN }, token = adminToken) =>
    t.http().put(CONNECTION_URL).set(...bearer(token)).send(body);

  async function runs(): Promise<RunRow[]> {
    const result = await t.pool.query<RunRow>(
      `SELECT kind, trigger, status, created, updated, error_code, idempotency_key FROM pos_import_runs WHERE venue_id = $1 ORDER BY created_at`,
      [venueId],
    );
    return result.rows;
  }

  describe('PUT /v1/venue/pos-connection', () => {
    it('connects with a valid key: 200, connected, one row (TC-1.1)', async () => {
      const response = await connect().expect(200);

      expect(response.body).toMatchObject({ account: ACCOUNT, status: 'connected' });
      const rows = await t.pool.query(`SELECT account, status, provider FROM pos_connections WHERE venue_id = $1`, [venueId]);
      expect(rows.rows).toEqual([{ account: ACCOUNT, status: 'connected', provider: 'poster' }]);
      expect(poster.requests.some((r) => r.method === 'menu.getProducts' && r.query.token === TOKEN)).toBe(true);
    });

    it('applies the default settings on connect: 21:00, window 21:30-22:30, publish immediately (TC-1.1)', async () => {
      await connect().expect(200);

      const row = await t.pool.query<{ import_time: string; pickup_from: string; pickup_to: string; publish_immediately: boolean }>(
        `SELECT import_time::text, pickup_from::text, pickup_to::text, publish_immediately FROM pos_connections WHERE venue_id = $1`,
        [venueId],
      );
      expect(row.rows[0]).toEqual({ import_time: '21:00:00', pickup_from: '21:30:00', pickup_to: '22:30:00', publish_immediately: true });
    });

    it('puts a menu job with trigger connect and key connect:<uuid> in the queue (TC-1.13)', async () => {
      await connect().expect(200);

      const rows = await runs();
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ kind: 'menu', trigger: 'connect', status: 'queued' });
      expect(rows[0]?.idempotency_key).toMatch(/^connect:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
      expect(await t.redis.llen('bull:pos-import:wait')).toBe(1);
    });

    it.each([
      ['https://cafe-zhyto.joinposter.com/'],
      ['http://cafe-zhyto.joinposter.com'],
      ['  Cafe-Zhyto.JoinPoster.com  '],
      ['HTTPS://CAFE-ZHYTO.JOINPOSTER.COM/'],
      ['cafe-zhyto/'],
    ])('accepts the full address %p and stores the account name cafe-zhyto', async (account) => {
      const response = await connect({ account, token: TOKEN }).expect(200);

      expect(response.body).toMatchObject({ account: ACCOUNT });
      const rows = await t.pool.query(`SELECT account FROM pos_connections WHERE venue_id = $1`, [venueId]);
      expect(rows.rows).toEqual([{ account: ACCOUNT }]);
    });

    it.each([
      ['an account with a space, capital and a symbol', { account: 'Bad Acc!', token: TOKEN }],
      ['an empty account', { account: '', token: TOKEN }],
      ['only a scheme', { account: 'https://', token: TOKEN }],
      ['only the Poster domain', { account: 'https://joinposter.com', token: TOKEN }],
      ['an address with a path', { account: 'https://cafe-zhyto.joinposter.com/manage', token: TOKEN }],
      ['a number as the account', { account: 42, token: TOKEN }],
      ['an account over 63 characters', { account: 'a'.repeat(64), token: TOKEN }],
      ['an empty key', { account: ACCOUNT, token: '' }],
      ['a key with a space', { account: ACCOUNT, token: 'abc def' }],
      ['a key over 200 characters', { account: ACCOUNT, token: 'k'.repeat(201) }],
      ['no key', { account: ACCOUNT }],
    ])('rejects %s with 400 VALIDATION_ERROR and saves nothing', async (_label, body) => {
      const response = await connect(body).expect(400);

      expect((response.body as ErrorBody).code).toBe('VALIDATION_ERROR');
      const rows = await t.pool.query(`SELECT 1 FROM pos_connections`);
      expect(rows.rowCount).toBe(0);
      expect(poster.requests).toHaveLength(0);
    });

    it('refuses the cashier role with 403 and no token with 401', async () => {
      await connect(undefined, cashierToken).expect(403);
      await t.http().put(CONNECTION_URL).send({ account: ACCOUNT, token: TOKEN }).expect(401);
    });
  });

  describe('token secrecy', () => {
    it('never returns the token from GET or PUT (TC-1.10)', async () => {
      const put = await connect().expect(200);
      const get = await t.http().get(CONNECTION_URL).set(...bearer(adminToken)).expect(200);

      expect(get.body).toMatchObject({ account: ACCOUNT, status: 'connected' });
      for (const body of [put.body, get.body]) {
        const text = JSON.stringify(body);
        expect(text).not.toContain(TOKEN);
        expect(text).not.toContain(TOKEN.slice(0, 8));
        expect(text).not.toMatch(/token/i);
      }
    });

    it('stores only ciphertext: no column holds the plaintext (TC-1.17)', async () => {
      await connect().expect(200);

      const row = await t.pool.query<{ ciphertext: Buffer; nonce: Buffer; tag: Buffer; as_text: string }>(
        `SELECT token_ciphertext AS ciphertext, token_nonce AS nonce, token_tag AS tag, c::text AS as_text
         FROM pos_connections c WHERE venue_id = $1`,
        [venueId],
      );
      const stored = row.rows[0];
      expect(stored?.ciphertext.length).toBeGreaterThan(0);
      expect(stored?.ciphertext.includes(Buffer.from(TOKEN))).toBe(false);
      expect(stored?.nonce).toHaveLength(12);
      expect(stored?.tag).toHaveLength(16);
      expect(stored?.as_text).not.toContain(TOKEN);
      expect(stored?.as_text).not.toContain(Buffer.from(TOKEN).toString('hex'));
    });

    it('keeps the token out of every log line, including the Poster request URL (TC-1.10)', async () => {
      const lines: string[] = [];
      const capture = (...args: unknown[]): void => {
        lines.push(args.map((a) => (a instanceof Error ? `${a.message}\n${a.stack ?? ''}` : typeof a === 'string' ? a : JSON.stringify(a))).join(' '));
      };
      const spies = (['log', 'warn', 'error', 'debug', 'verbose', 'fatal'] as const).map((level) =>
        jest.spyOn(Logger.prototype, level).mockImplementation(capture),
      );
      const consoleSpies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((level) =>
        jest.spyOn(console, level).mockImplementation(capture),
      );
      const stdout = jest.spyOn(process.stdout, 'write').mockImplementation((chunk: unknown) => {
        capture(String(chunk));
        return true;
      });
      try {
        await connect().expect(200);
        await t.http().get(CONNECTION_URL).set(...bearer(adminToken)).expect(200);
        await connect({ account: ACCOUNT, token: 'wrong key' }).expect(400);
      } finally {
        stdout.mockRestore();
        for (const spy of [...spies, ...consoleSpies]) spy.mockRestore();
      }

      expect(lines.join('\n')).not.toContain(TOKEN);
    });
  });

  describe('with the worker', () => {
    let worker: TestWorker;

    beforeAll(async () => {
      // The tests above leave their connect job waiting in the pos-import queue. A worker started on top of it
      // imports that menu while the next beforeEach truncates the tables: a Postgres deadlock.
      // Start the worker on an empty queue and database instead.
      await t.reset();
      worker = await createTestWorker({ recognize: () => Promise.reject(new Error('Vision is not used by POS tests')) });
    });

    afterAll(async () => {
      await worker.close();
    });

    async function connectAndImport(): Promise<RunRow> {
      await connect().expect(200);
      return waitFor(async () => (await runs()).find((r) => r.kind === 'menu' && r.status !== 'queued' && r.status !== 'running'), 'the menu import');
    }

    async function menuItems(): Promise<MenuItemBody[]> {
      const response = await t.http().get('/v1/venue/menu-items').set(...bearer(adminToken)).expect(200);
      return (response.body as { items: MenuItemBody[] }).items;
    }

    it('imports the menu: three pos items with external_id and a journal row created = 3 (TC-4.1)', async () => {
      const run = await connectAndImport();

      expect(run).toMatchObject({ kind: 'menu', trigger: 'connect', status: 'succeeded', created: 3, updated: 0, error_code: null });
      const items = (await menuItems()).sort((a, b) => a.name.localeCompare(b.name, 'uk'));
      expect(items.map((i) => ({ name: i.name, price: i.base_price_minor, source: i.source, external_id: i.external_id }))).toEqual([
        { name: 'Борщ з пампушками', price: 9500, source: 'pos', external_id: '102' },
        { name: 'Вода мінеральна', price: 4000, source: 'pos', external_id: '103' },
        { name: 'Круасан з мигдалем', price: 6500, source: 'pos', external_id: '101' },
      ]);
    });

    it('keeps the stock key only for goods: the dish (ingredient_id "0") has none', async () => {
      await connectAndImport();

      const rows = await t.pool.query<{ external_id: string; external_stock_id: string | null }>(
        `SELECT external_id, external_stock_id FROM menu_items WHERE venue_id = $1 ORDER BY external_id`,
        [venueId],
      );
      expect(rows.rows).toEqual([
        { external_id: '101', external_stock_id: '5001' },
        { external_id: '102', external_stock_id: null },
        { external_id: '103', external_stock_id: '5003' },
      ]);
    });

    it('creates the Poster category by name for imported items', async () => {
      await connectAndImport();

      const response = await t.http().get('/v1/venue/categories').set(...bearer(adminToken)).expect(200);
      const names = (response.body as { items: { name: string }[] }).items.map((c) => c.name);
      expect(names).toEqual(expect.arrayContaining(['Випічка', 'Перші страви']));
    });

    it('skips semi-finished products and items sold by weight (TC-4.9)', async () => {
      await connectAndImport();

      const names = (await menuItems()).map((i) => i.name);
      expect(names).not.toContain('Заготовка тіста');
      expect(names).not.toContain('Сир на вагу');
      const stored = await t.pool.query<{ external_id: string }>(`SELECT external_id FROM menu_items WHERE venue_id = $1`, [venueId]);
      expect(stored.rows.map((r) => r.external_id).sort()).toEqual(['101', '102', '103']);
    });

    it('stores the prime cost in kopecks, or null when Poster has none (TC-4.12)', async () => {
      const dish = poster.products.find((p) => p.product_id === '102');
      if (dish) delete dish.cost;
      await connectAndImport();

      const rows = await t.pool.query<{ external_id: string; cost: number | null }>(
        `SELECT external_id, cost_price_minor AS cost FROM menu_items WHERE venue_id = $1 ORDER BY external_id`,
        [venueId],
      );
      expect(rows.rows).toEqual([
        { external_id: '101', cost: 3200 },
        { external_id: '102', cost: null },
        { external_id: '103', cost: 1500 },
      ]);
    });

    it('takes the price of the first visible spot', async () => {
      const first = poster.products.find((p) => p.product_id === '101');
      if (first) first.spots = [{ spot_id: '9', price: '1', visible: '0' }, { spot_id: '1', price: '7100', visible: '1' }];
      await connectAndImport();

      const price = await t.pool.query<{ p: number }>(`SELECT base_price_minor AS p FROM menu_items WHERE external_id = '101'`);
      expect(price.rows[0]?.p).toBe(7100);
    });

    it('does not touch the manual menu and does not duplicate on a second connect', async () => {
      const category = await t.http().post('/v1/venue/categories').set(...bearer(adminToken)).send({ name: 'Ручна' }).expect(201);
      const categoryId = (category.body as { id: string }).id;
      await t.http().post('/v1/venue/menu-items').set(...bearer(adminToken)).send({ name: 'Домашній пиріг', category_id: categoryId, base_price_minor: 5000 }).expect(201);

      await connectAndImport();

      const items = await menuItems();
      expect(items).toHaveLength(4);
      expect(items.find((i) => i.name === 'Домашній пиріг')).toMatchObject({ source: 'manual', external_id: null });
    });

    it('shows pos items to the cashier too', async () => {
      await connectAndImport();

      const response = await t.http().get('/v1/venue/menu-items').set(...bearer(cashierToken)).expect(200);
      expect((response.body as { items: MenuItemBody[] }).items.every((i) => i.source === 'pos')).toBe(true);
    });
  });

  describe('fake Poster formats (TC-13.9, menu part)', () => {
    it('answers menu.getProducts in the documented shape', async () => {
      const response = await fetch(`${poster.baseUrl}/menu.getProducts?token=${TOKEN}`);
      const body = (await response.json()) as { response: Record<string, unknown>[] };

      expect(response.status).toBe(200);
      const first = body.response[0];
      expect(Object.keys(first ?? {})).toEqual(
        expect.arrayContaining(['product_id', 'product_name', 'menu_category_id', 'category_name', 'type', 'cost', 'unit', 'weight_flag', 'spots']),
      );
      expect(typeof first?.product_id).toBe('string');
      expect(body.response.map((p) => p.type)).toEqual(expect.arrayContaining([POSTER_TYPE.semiFinished, POSTER_TYPE.dish, POSTER_TYPE.product]));
    });

    it('answers storage.getStorageLeftovers like a real account: only ingredients and goods, never dishes', async () => {
      poster.leftovers = [leftover('5001', '6'), leftover('7001', '2.5', 'kg', LEFTOVER_TYPE.ingredient)];
      const response = await fetch(`${poster.baseUrl}/storage.getStorageLeftovers?token=${TOKEN}`);
      const body = (await response.json()) as { response: Record<string, unknown>[] };

      expect(body.response.map((r) => r.ingredients_type)).toEqual([LEFTOVER_TYPE.goods, LEFTOVER_TYPE.ingredient]);
      const dishes = poster.products.filter((p) => p.type === POSTER_TYPE.dish);
      expect(dishes.every((d) => d.ingredient_id === '0')).toBe(true);
    });

    it('answers a bad token with error code 11', async () => {
      const response = await fetch(`${poster.baseUrl}/menu.getProducts?token=nope`);

      expect(await response.json()).toEqual({ error: { code: 11, message: 'Bad access token' } });
    });

    it('signs a stock webhook as md5(account;object;object_id;action;data;time;secret)', () => {
      const hook = buildStockWebhook({ account: ACCOUNT, secret: 's', elementId: '5001', storageId: '1', valueRelative: -1, valueAbsolute: 9, time: '1766400000' });

      expect(hook).toMatchObject({ account: ACCOUNT, object: 'stock', object_id: '5001', action: 'changed', time: '1766400000' });
      expect(String(hook.verify)).toMatch(/^[0-9a-f]{32}$/);
    });
  });
});
