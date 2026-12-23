import { FakePoster, LEFTOVER_TYPE, startFakePoster } from './support/fake-poster';
import {
  ACCOUNT,
  buyLot,
  createFastQueue,
  finishedRun,
  KYIV,
  LATE_WINDOW,
  posClock,
  leftover,
  lotsOf,
  PASSED_WINDOW,
  runsOf,
  runStock,
  setWindow,
  startStockRun,
  TOKEN,
  venueToday,
  waitFor,
} from './support/pos-stock';
import { createTestApp, TestApp } from './support/test-app';
import { FAKE_POSTER_PORT } from './support/test-env';
import { createTestWorker, TestWorker } from './support/test-worker';
import type { PosImportQueue } from '../src/pos/pos.queue';

const URL_ = '/v1/venue/pos-connection';

describe('POS stock import: Poster leftovers -> lots (slice 5)', () => {
  let t: TestApp;
  let poster: FakePoster;
  let worker: TestWorker;
  let queue: PosImportQueue;
  let venueId: string;
  let adminToken: string;

  beforeAll(async () => {
    poster = await startFakePoster(FAKE_POSTER_PORT);
    t = await createTestApp();
    worker = await createTestWorker({ recognize: () => Promise.reject(new Error('Vision is not used by POS tests')) }, undefined, { posClock });
    queue = createFastQueue();
  });

  afterAll(async () => {
    await queue.close();
    await worker.close();
    await t.close();
    await poster.close();
  });

  const bearer = (): [string, string] => ['Authorization', `Bearer ${adminToken}`];

  /** Connects and waits for the menu import of the connect; P1 costs 100,00 in the menu, so the 50 % lot is 50,00. */
  async function connectVenue(): Promise<void> {
    const first = poster.products.find((p) => p.product_id === '101');
    if (first) first.spots = [{ spot_id: '1', price: '10000', visible: '1' }];
    await t.http().put(URL_).set(...bearer()).send({ account: ACCOUNT, token: TOKEN }).expect(200);
    await waitFor(async () => (await runsOf(t, venueId, 'menu')).find((r) => r.status === 'succeeded'), 'the connect menu import');
    await setWindow(t, venueId, LATE_WINDOW);
    poster.requests = [];
  }

  beforeEach(async () => {
    await t.reset();
    poster.reset();
    poster.validTokens.add(TOKEN);
    venueId = await t.createVenue({ timezone: KYIV });
    await t.createStaff({ venueId, login: 'admin.maria', role: 'admin' });
    adminToken = (await t.login('admin.maria')).access_token;
    await connectVenue();
  });

  describe('creating lots', () => {
    it('P1 with leftover 10 -> one active lot: 10 pcs, 50,00, window 23:50-23:59 Kyiv on the venue day (TC-5.1, 4.2)', async () => {
      poster.leftovers = [leftover('5001', '10')];

      const run = await runStock(t, queue, venueId);

      expect(run).toMatchObject({ kind: 'stock', trigger: 'manual', status: 'succeeded', created: 1, updated: 0, error_code: null });
      const lots = await lotsOf(t, venueId);
      expect(lots).toHaveLength(1);
      expect(lots[0]).toMatchObject({
        external_id: '101',
        name: 'Круасан з мигдалем',
        quantity: 10,
        base_price_minor: 5000,
        status: 'active',
        pos_import_date: venueToday(),
        from_local: '23:50:00',
        to_local: '23:59:00',
      });
      expect(lots[0]?.from_date).toBe(lots[0]?.pos_import_date);
    });

    it('other goods (key = their ingredient_id) get a lot as well, priced with the venue discount (TC-4.3)', async () => {
      poster.leftovers = [leftover('5003', '4')];

      await runStock(t, queue, venueId);

      const lots = await lotsOf(t, venueId);
      expect(lots.map((l) => ({ id: l.external_id, quantity: l.quantity, price: l.base_price_minor }))).toEqual([
        { id: '103', quantity: 4, price: 2000 },
      ]);
    });

    it('a dish (tech card) is in the menu but never gets a lot from the stock, even for a row keyed by its product_id', async () => {
      poster.leftovers = [leftover('102', '4', 'p', LEFTOVER_TYPE.ingredient), leftover('102', '4'), leftover('0', '4')];

      const run = await runStock(t, queue, venueId);

      expect(run).toMatchObject({ status: 'succeeded', created: 0 });
      expect(await lotsOf(t, venueId)).toHaveLength(0);
      const dish = await t.pool.query<{ source: string; external_stock_id: string | null }>(
        `SELECT source::text AS source, external_stock_id FROM menu_items WHERE venue_id = $1 AND external_id = '102'`,
        [venueId],
      );
      expect(dish.rows).toEqual([{ source: 'pos', external_stock_id: null }]);
    });

    it('an ingredient row never makes a lot, even when its id equals the key of goods', async () => {
      poster.leftovers = [leftover('5001', '10', 'p', LEFTOVER_TYPE.ingredient)];

      await runStock(t, queue, venueId);

      expect(await lotsOf(t, venueId)).toHaveLength(0);
    });

    it('one lot per item: two goods with leftovers -> two lots', async () => {
      poster.leftovers = [leftover('5001', '10'), leftover('5003', '4')];

      const run = await runStock(t, queue, venueId);

      expect(run.created).toBe(2);
      expect((await lotsOf(t, venueId)).map((l) => l.external_id).sort()).toEqual(['101', '103']);
    });

    it('floors a fraction and skips kg/l, zero, negative and tiny leftovers (TC-4.4, 4.5)', async () => {
      poster.leftovers = [leftover('5001', '3.7'), leftover('5003', '0.4'), leftover('5002', '2', 'kg'), leftover('9999', '5', 'l')];

      await runStock(t, queue, venueId);

      const lots = await lotsOf(t, venueId);
      expect(lots.map((l) => ({ id: l.external_id, quantity: l.quantity }))).toEqual([{ id: '101', quantity: 3 }]);
    });

    it.each([['0'], ['-2']])('no lot for a leftover of %s', async (left) => {
      poster.leftovers = [leftover('5001', left)];

      const run = await runStock(t, queue, venueId);

      expect(run.status).toBe('succeeded');
      expect(await lotsOf(t, venueId)).toHaveLength(0);
    });

    it('ignores a leftover whose key matches no menu item (TC-4.7)', async () => {
      poster.leftovers = [leftover('424242', '8')];

      await runStock(t, queue, venueId);

      expect(await lotsOf(t, venueId)).toHaveLength(0);
    });

    it('creates drafts when publish_immediately is off (TC-4.8)', async () => {
      await t.pool.query(`UPDATE pos_connections SET publish_immediately = false WHERE venue_id = $1`, [venueId]);
      poster.leftovers = [leftover('5001', '10')];

      await runStock(t, queue, venueId);

      const lots = await lotsOf(t, venueId);
      expect(lots).toHaveLength(1);
      expect(lots[0]?.status).toBe('draft');
      const published = await t.pool.query<{ published_at: Date | null }>(`SELECT published_at FROM lots WHERE venue_id = $1`, [venueId]);
      expect(published.rows[0]?.published_at).toBeNull();
    });

    it('copies the allergens of the menu item (TC-4.11)', async () => {
      await t.pool.query(`UPDATE menu_items SET allergens = '{gluten,nuts}' WHERE venue_id = $1 AND external_id = '101'`, [venueId]);
      poster.leftovers = [leftover('5001', '10')];

      await runStock(t, queue, venueId);

      expect((await lotsOf(t, venueId))[0]?.allergens).toEqual(['gluten', 'nuts']);
    });

    it('does not touch a Snap & Sell lot of the same item; the POS lot is a separate one (TC-5.13)', async () => {
      const item = await t.pool.query<{ id: string }>(`SELECT id FROM menu_items WHERE venue_id = $1 AND external_id = '101'`, [venueId]);
      await t.pool.query(
        `INSERT INTO lots (venue_id, menu_item_id, name, base_price_minor, quantity, pickup_from, pickup_to, status, published_at)
         VALUES ($1, $2, 'Фото-лот', 4000, 6, now() + interval '1 hour', now() + interval '2 hours', 'active', now())`,
        [venueId, item.rows[0]?.id],
      );
      poster.leftovers = [leftover('5001', '10')];

      await runStock(t, queue, venueId);

      const lots = await lotsOf(t, venueId);
      expect(lots).toHaveLength(2);
      expect(lots.find((l) => l.pos_import_date === null)).toMatchObject({ name: 'Фото-лот', quantity: 6, base_price_minor: 4000 });
      expect(lots.find((l) => l.pos_import_date !== null)).toMatchObject({ quantity: 10 });
    });

    it('uses the venue timezone for the window and the day (TC-5.4)', async () => {
      await t.pool.query(`UPDATE venues SET timezone = 'Asia/Tokyo' WHERE id = $1`, [venueId]);
      poster.leftovers = [leftover('5001', '10')];

      await runStock(t, queue, venueId);

      const lots = await lotsOf(t, venueId, 'Asia/Tokyo');
      expect(lots).toHaveLength(1);
      expect(lots[0]).toMatchObject({ from_local: '23:50:00', to_local: '23:59:00', pos_import_date: venueToday('Asia/Tokyo') });
    });
  });

  describe('prices', () => {
    it('applies the item discount over the venue discount (TC-5.5)', async () => {
      await t.pool.query(`UPDATE menu_items SET discount_percent = 10 WHERE venue_id = $1 AND external_id = '103'`, [venueId]);
      poster.leftovers = [leftover('5003', '4')];

      await runStock(t, queue, venueId);

      expect((await lotsOf(t, venueId))[0]?.base_price_minor).toBe(3600);
    });

    it('lifts the price to the cost floor and counts floor_applied (TC-5.6)', async () => {
      await t.pool.query(`UPDATE venues SET min_markup_percent = 20 WHERE id = $1`, [venueId]);
      poster.leftovers = [leftover('5001', '10')];
      // P1: menu 100,00, cost 32,00: the 50 % price 50,00 is above the floor 38,40, so nothing is lifted.
      const plain = await runStock(t, queue, venueId);
      expect(plain.floor_applied).toBe(0);

      await t.pool.query(`UPDATE venues SET lot_discount_percent = 90 WHERE id = $1`, [venueId]);
      // The POS lot has its status history (created by the import), like every other lot.
      await t.pool.query(`DELETE FROM lot_status_history WHERE lot_id IN (SELECT id FROM lots WHERE venue_id = $1)`, [venueId]);
      await t.pool.query(`DELETE FROM lots WHERE venue_id = $1`, [venueId]);
      const lifted = await runStock(t, queue, venueId);

      expect(lifted.floor_applied).toBe(1);
      expect((await lotsOf(t, venueId))[0]?.base_price_minor).toBe(3840);
    });

    it('takes the menu price refreshed in the same run: the menu is imported first (TC-5.2)', async () => {
      const first = poster.products.find((p) => p.product_id === '101');
      if (first) first.spots = [{ spot_id: '1', price: '12000', visible: '1' }];
      poster.leftovers = [leftover('5001', '10')];

      await runStock(t, queue, venueId);

      expect((await lotsOf(t, venueId))[0]?.base_price_minor).toBe(6000);
    });
  });

  describe('the menu is refreshed first', () => {
    it('an item gone from Poster becomes manual and gets no lot (TC-2.2, 4.6)', async () => {
      poster.products = poster.products.filter((p) => p.product_id !== '101');
      poster.leftovers = [leftover('5001', '10'), leftover('5003', '4')];

      await runStock(t, queue, venueId);

      const item = await t.pool.query<{ source: string }>(`SELECT source::text AS source FROM menu_items WHERE venue_id = $1 AND external_id = '101'`, [venueId]);
      expect(item.rows[0]?.source).toBe('manual');
      expect((await lotsOf(t, venueId)).map((l) => l.external_id)).toEqual(['103']);
    });

    it('uses at most two Poster requests per run: getProducts and getStorageLeftovers (TC-5.15)', async () => {
      poster.leftovers = [leftover('5001', '10'), leftover('5003', '4')];
      poster.requests = [];

      await runStock(t, queue, venueId);

      expect(poster.requests.map((r) => r.method).sort()).toEqual(['menu.getProducts', 'storage.getStorageLeftovers']);
    });
  });

  describe('the same day again', () => {
    it('without orders: the same lot, quantity = the new leftover (done-condition, TC-5.7)', async () => {
      poster.leftovers = [leftover('5001', '10')];
      await runStock(t, queue, venueId);
      const [before] = await lotsOf(t, venueId);

      poster.leftovers = [leftover('5001', '7')];
      const run = await runStock(t, queue, venueId);

      const lots = await lotsOf(t, venueId);
      expect(lots).toHaveLength(1);
      expect(lots[0]).toMatchObject({ id: before?.id, quantity: 7, status: 'active' });
      expect(run).toMatchObject({ status: 'succeeded', created: 0, updated: 1 });
    });

    it('with an order on the lot: the lot is left as it is and counted as skipped (TC-5.8)', async () => {
      poster.leftovers = [leftover('5001', '10')];
      await runStock(t, queue, venueId);
      const [lot] = await lotsOf(t, venueId);
      await buyLot(t, venueId, lot?.id ?? '', 2, 8);

      poster.leftovers = [leftover('5001', '7')];
      const run = await runStock(t, queue, venueId);

      expect((await lotsOf(t, venueId))[0]).toMatchObject({ id: lot?.id, quantity: 10 });
      expect(run).toMatchObject({ status: 'succeeded', created: 0, updated: 0, skipped: 1 });
    });

    it('does not bring back a withdrawn lot or change its status (TC-5.9)', async () => {
      poster.leftovers = [leftover('5001', '10')];
      await runStock(t, queue, venueId);
      await t.pool.query(`UPDATE lots SET status = 'withdrawn' WHERE venue_id = $1`, [venueId]);

      poster.leftovers = [leftover('5001', '7')];
      await runStock(t, queue, venueId);

      const lots = await lotsOf(t, venueId);
      expect(lots).toHaveLength(1);
      expect(lots[0]?.status).toBe('withdrawn');
    });

    it('a lot of another day is not touched; today gets its own lot (TC-5.11)', async () => {
      poster.leftovers = [leftover('5001', '10')];
      await runStock(t, queue, venueId);
      await t.pool.query(`UPDATE lots SET pos_import_date = pos_import_date - 1 WHERE venue_id = $1`, [venueId]);

      poster.leftovers = [leftover('5001', '7')];
      await runStock(t, queue, venueId);

      const lots = await lotsOf(t, venueId);
      expect(lots).toHaveLength(2);
      expect(lots.map((l) => l.quantity).sort()).toEqual([10, 7]);
    });
  });

  describe('pickup window already passed (TC-5.3)', () => {
    it('creates no lots, the run succeeds with warning pickup_window_passed and the connection points to it', async () => {
      await setWindow(t, venueId, PASSED_WINDOW);
      poster.leftovers = [leftover('5001', '10')];

      const run = await runStock(t, queue, venueId);

      expect(run).toMatchObject({ status: 'succeeded', created: 0, updated: 0, warning_code: 'pickup_window_passed' });
      expect(await lotsOf(t, venueId)).toHaveLength(0);
      const connection = await t.pool.query<{ last_warning_run_id: string | null }>(`SELECT last_warning_run_id FROM pos_connections WHERE venue_id = $1`, [venueId]);
      expect(connection.rows[0]?.last_warning_run_id).toBe(run.id);
    });
  });

  describe('journal and connection state', () => {
    it('records success on the connection: status connected, last_success_at set (TC-8.x)', async () => {
      poster.leftovers = [leftover('5001', '10')];

      await runStock(t, queue, venueId);

      const connection = await t.pool.query<{ status: string; last_success_at: Date | null; last_error_code: string | null }>(
        `SELECT status::text AS status, last_success_at, last_error_code FROM pos_connections WHERE venue_id = $1`,
        [venueId],
      );
      expect(connection.rows[0]?.status).toBe('connected');
      expect(connection.rows[0]?.last_success_at).not.toBeNull();
      expect(connection.rows[0]?.last_error_code).toBeNull();
    });
  });

  describe('scheduled job (TC-2.10, 2.11)', () => {
    async function schedule(): Promise<void> {
      await queue.raw.add('scheduled', { venueId }, { removeOnComplete: true, removeOnFail: true });
    }

    it('turns the scheduled job into a stock run schedule:<venue local date> with the lot', async () => {
      poster.leftovers = [leftover('5001', '10')];

      await schedule();

      const run = await waitFor(async () => (await runsOf(t, venueId, 'stock')).find((r) => r.status === 'succeeded'), 'the scheduled run');
      expect(run).toMatchObject({ trigger: 'schedule', idempotency_key: `schedule:${venueToday()}`, created: 1 });
      expect(await lotsOf(t, venueId)).toHaveLength(1);
    });

    it('a second scheduled job on the same day makes no second run and no second lot', async () => {
      poster.leftovers = [leftover('5001', '10')];
      await schedule();
      await waitFor(async () => (await runsOf(t, venueId, 'stock')).find((r) => r.status === 'succeeded'), 'the scheduled run');

      await schedule();
      await new Promise((resolve) => setTimeout(resolve, 1000));

      expect(await runsOf(t, venueId, 'stock')).toHaveLength(1);
      expect(await lotsOf(t, venueId)).toHaveLength(1);
    });
  });

  describe('disconnect during a run (TC-6.8, 3.8)', () => {
    it('writes no lots and leaves no connection behind', async () => {
      poster.leftovers = [leftover('5001', '10')];
      poster.leftoversDelayMs = 1500;
      const runId = await startStockRun(t, queue, venueId);
      await waitFor(() => Promise.resolve(poster.requests.some((r) => r.method === 'storage.getStorageLeftovers') ? true : undefined), 'the leftovers request');

      await t.http().delete(URL_).set(...bearer()).expect(204);
      const run = await finishedRun(t, runId);

      expect(await lotsOf(t, venueId)).toHaveLength(0);
      expect(run.created).toBe(0);
      expect((await t.pool.query(`SELECT 1 FROM pos_connections WHERE venue_id = $1`, [venueId])).rowCount).toBe(0);
    });
  });

  describe('fake Poster formats (TC-13.9, leftovers part)', () => {
    it('answers storage.getStorageLeftovers with string numbers and the documented fields', async () => {
      poster.leftovers = [leftover('5001', '10.5')];

      const response = await fetch(`${poster.baseUrl}/storage.getStorageLeftovers?token=${TOKEN}`);
      const body = (await response.json()) as { response: Record<string, unknown>[] };

      expect(Object.keys(body.response[0] ?? {})).toEqual(
        expect.arrayContaining(['ingredient_id', 'ingredient_name', 'ingredient_left', 'ingredient_unit', 'ingredients_type']),
      );
      expect(typeof body.response[0]?.ingredient_left).toBe('string');
    });

    it('can fail the next N requests with 503', async () => {
      poster.failNext = 1;

      const first = await fetch(`${poster.baseUrl}/menu.getProducts?token=${TOKEN}`);
      const second = await fetch(`${poster.baseUrl}/menu.getProducts?token=${TOKEN}`);

      expect([first.status, second.status]).toEqual([503, 200]);
    });
  });
});
