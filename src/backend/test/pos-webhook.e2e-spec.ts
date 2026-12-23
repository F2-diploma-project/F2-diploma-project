import { Logger } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { buildStockWebhook, FakePoster, startFakePoster } from './support/fake-poster';
import {
  ACCOUNT,
  buyLot,
  createFastQueue,
  KYIV,
  LATE_WINDOW,
  leftover,
  lotsOf,
  posClock,
  runStock,
  runsOf,
  setWindow,
  TOKEN,
  waitFor,
} from './support/pos-stock';
import { createTestApp, TestApp } from './support/test-app';
import { FAKE_POSTER_PORT } from './support/test-env';
import { createTestWorker, TestWorker } from './support/test-worker';
import { POS_IMPORT_QUEUE } from '../src/pos/pos.tokens';
import type { PosImportQueue } from '../src/pos/pos.queue';

const URL_ = '/v1/pos/poster/webhooks';
const SECRET = 'poster-app-secret-for-tests';

describe('POS stock webhook (slice 6)', () => {
  let t: TestApp;
  let poster: FakePoster;
  let worker: TestWorker;
  let queue: PosImportQueue;
  let venueId: string;
  let adminToken: string;

  beforeAll(async () => {
    process.env.POSTER_APPLICATION_SECRET = SECRET;
    poster = await startFakePoster(FAKE_POSTER_PORT);
    t = await createTestApp();
    worker = await createTestWorker({ recognize: () => Promise.reject(new Error('Vision is not used by POS tests')) }, undefined, { posClock });
    queue = createFastQueue();
  });

  afterAll(async () => {
    delete process.env.POSTER_APPLICATION_SECRET;
    await queue.close();
    await worker.close();
    await t.close();
    await poster.close();
  });

  const bearer = (): [string, string] => ['Authorization', `Bearer ${adminToken}`];
  const hook = (over: { account?: string; secret?: string; element?: string; absolute: number; relative?: number; time?: string }) =>
    buildStockWebhook({
      account: over.account ?? ACCOUNT,
      secret: over.secret ?? SECRET,
      elementId: over.element ?? '5001',
      storageId: '1',
      valueRelative: over.relative ?? -1,
      valueAbsolute: over.absolute,
      time: over.time,
    });
  const post = (body: unknown) => t.http().post(URL_).send(body as object);
  const webhookRuns = async () => (await runsOf(t, venueId, 'webhook')).filter((r) => r.trigger === 'webhook');
  const lot = async () => (await lotsOf(t, venueId))[0];
  const settled = async (): Promise<void> => {
    await waitFor(async () => ((await webhookRuns()).every((r) => ['succeeded', 'failed', 'skipped'].includes(r.status)) ? true : undefined), 'webhook runs to finish');
  };
  const connection = async () =>
    (await t.pool.query<{ last_warning_run_id: string | null }>(`SELECT last_warning_run_id FROM pos_connections WHERE venue_id = $1`, [venueId])).rows[0];

  function captureLogs(): { lines: string[]; restore: () => void } {
    const lines: string[] = [];
    const spies = (['log', 'warn', 'error'] as const).map((l) =>
      jest.spyOn(Logger.prototype, l).mockImplementation((...args: unknown[]) => { lines.push(args.map(String).join(' ')); }),
    );
    return { lines, restore: () => { spies.forEach((s) => { s.mockRestore(); }); } };
  }

  beforeEach(async () => {
    await t.reset();
    poster.reset();
    poster.validTokens.add(TOKEN);
    venueId = await t.createVenue({ timezone: KYIV });
    await t.createStaff({ venueId, login: 'admin.maria', role: 'admin' });
    adminToken = (await t.login('admin.maria')).access_token;
    const first = poster.products.find((p) => p.product_id === '101');
    if (first) first.spots = [{ spot_id: '1', price: '10000', visible: '1' }];
    await t.http().put('/v1/venue/pos-connection').set(...bearer()).send({ account: ACCOUNT, token: TOKEN }).expect(200);
    await waitFor(async () => (await runsOf(t, venueId, 'menu')).find((r) => r.status === 'succeeded'), 'the connect menu import');
    await setWindow(t, venueId, LATE_WINDOW);
    poster.leftovers = [leftover('5001', '10')];
    await runStock(t, queue, venueId);
    expect((await lot())?.quantity).toBe(10);
  });

  describe('quantity from a valid signed delivery', () => {
    it('value_absolute=6 -> 200 and today\'s POS lot 10 -> 6, processed as a webhook run (TC-7.2)', async () => {
      await post(hook({ absolute: 6 })).expect(200);

      await waitFor(async () => ((await lot())?.quantity === 6 ? true : undefined), 'lot to become 6');
      await settled();
      const runs = await webhookRuns();
      expect(runs).toHaveLength(1);
      expect(runs[0]).toMatchObject({ kind: 'webhook', trigger: 'webhook', status: 'succeeded' });
      expect(runs[0]?.idempotency_key).toMatch(/^webhook:/);
    });

    it('the same delivery again -> 200, still 6, one run (dedupe key in pos_import_runs) (TC-7.3)', async () => {
      const body = hook({ absolute: 6 });
      await post(body).expect(200);
      await waitFor(async () => ((await lot())?.quantity === 6 ? true : undefined), 'lot to become 6');
      await settled();

      await post(body).expect(200);
      await new Promise((resolve) => setTimeout(resolve, 300));

      expect((await lot())?.quantity).toBe(6);
      expect(await webhookRuns()).toHaveLength(1);
    });

    it('an increase never raises the quantity (TC-7.4)', async () => {
      await post(hook({ absolute: 25, relative: 15 })).expect(200);
      await settled();
      await waitFor(async () => ((await webhookRuns()).length === 1 ? true : undefined), 'the run row');
      await settled();

      expect((await lot())?.quantity).toBe(10);
    });

    it('available = min(lot, max(poster - unredeemed, 0)): Poster 8, 3 unredeemed, lot 10 -> 5 (TC-7.5)', async () => {
      await buyLot(t, venueId, (await lot())?.id ?? '', 3, 3);

      await post(hook({ absolute: 8 })).expect(200);

      await waitFor(async () => ((await lot())?.quantity === 5 ? true : undefined), 'lot to become 5');
    });

    it('redeemed orders are not subtracted: Poster 8, 3 redeemed, lot 10 -> 8 is capped by the lot -> 8 (TC-7.6)', async () => {
      const lotId = (await lot())?.id ?? '';
      await buyLot(t, venueId, lotId, 3, 0);
      await t.pool.query(`UPDATE orders SET status = 'redeemed' WHERE lot_id = $1`, [lotId]);

      await post(hook({ absolute: 8 })).expect(200);

      await waitFor(async () => ((await lot())?.quantity === 8 ? true : undefined), 'lot to become 8');
    });

    it('Poster 3 with 4 unredeemed -> 0, lot sold_out, run warning discrepancy, last_warning_run_id set (TC-7.7, 10.8)', async () => {
      await buyLot(t, venueId, (await lot())?.id ?? '', 4, 4);

      await post(hook({ absolute: 3 })).expect(200);

      await waitFor(async () => ((await lot())?.status === 'sold_out' ? true : undefined), 'lot to become sold_out');
      await settled();
      const run = (await webhookRuns())[0];
      expect(run?.warning_code).toBe('discrepancy');
      expect((await lot())?.quantity).toBe(0);
      expect((await connection())?.last_warning_run_id).toBe(run?.id);
    });

    it('Poster 0 -> quantity 0 and sold_out, no discrepancy without orders (TC-7.8)', async () => {
      await post(hook({ absolute: 0 })).expect(200);

      await waitFor(async () => ((await lot())?.status === 'sold_out' ? true : undefined), 'lot to become sold_out');
      await settled();
      expect((await webhookRuns())[0]?.warning_code).toBeNull();
    });

    it.each([['withdrawn'], ['sold_out']])('a %s lot is left untouched (TC-7.9)', async (status) => {
      await t.pool.query(`UPDATE lots SET status = $2 WHERE venue_id = $1`, [venueId, status]);

      await post(hook({ absolute: 2 })).expect(200);
      await waitFor(async () => ((await webhookRuns()).length === 1 ? true : undefined), 'the run row');
      await settled();

      expect(await lot()).toMatchObject({ quantity: 10, status });
    });

    it('a draft lot stays a draft, quantity reduced (TC-7.10)', async () => {
      await t.pool.query(`UPDATE lots SET status = 'draft' WHERE venue_id = $1`, [venueId]);

      await post(hook({ absolute: 6 })).expect(200);

      await waitFor(async () => ((await lot())?.quantity === 6 ? true : undefined), 'lot to become 6');
      expect((await lot())?.status).toBe('draft');
    });

    it('a lot from Snap & Sell (no pos_import_date) is skipped (TC-7.11)', async () => {
      await t.pool.query(`UPDATE lots SET pos_import_date = NULL WHERE venue_id = $1`, [venueId]);

      await post(hook({ absolute: 2 })).expect(200);
      await waitFor(async () => ((await webhookRuns()).length === 1 ? true : undefined), 'the run row');
      await settled();

      expect((await lot())?.quantity).toBe(10);
      expect((await webhookRuns())[0]?.status).toBe('succeeded');
    });

    it('a dish product_id or an ingredient id is no stock key: today\'s POS lot of the dish is not changed', async () => {
      // Dishes never get lots from the stock; the lot is moved to the dish only to see that its id does not match.
      await t.pool.query(
        `UPDATE lots SET menu_item_id = (SELECT id FROM menu_items WHERE venue_id = $1 AND external_id = '102') WHERE venue_id = $1`,
        [venueId],
      );

      await post(hook({ absolute: 1, element: '102' })).expect(200);
      await post(hook({ absolute: 2, element: '0' })).expect(200);
      await waitFor(async () => ((await webhookRuns()).length === 2 ? true : undefined), 'the run rows');
      await settled();

      expect((await lot())?.quantity).toBe(10);
    });

    it('an element with no menu item / no lot today changes nothing (TC-7.12)', async () => {
      await post(hook({ absolute: 1, element: '424242' })).expect(200);
      await new Promise((resolve) => setTimeout(resolve, 300));

      expect((await lot())?.quantity).toBe(10);
    });
  });

  describe('rejections and ignored deliveries', () => {
    it('a bad signature -> 401, security log pos.webhook.bad_signature, no run row, nothing changed (TC-7.13)', async () => {
      const logs = captureLogs();
      try {
        await post(hook({ absolute: 6, secret: 'wrong-secret' })).expect(401);
      } finally {
        logs.restore();
      }

      expect(logs.lines.join('\n')).toContain('pos.webhook.bad_signature');
      expect(logs.lines.join('\n')).not.toContain(SECRET);
      expect(await webhookRuns()).toHaveLength(0);
      expect((await lot())?.quantity).toBe(10);
    });

    it('tampered data with the original verify -> 401 (TC-7.13)', async () => {
      const body = hook({ absolute: 6 });
      body.data = String(body.data).replace('"value_absolute":6', '"value_absolute":0');

      await post(body).expect(401);

      expect(await webhookRuns()).toHaveLength(0);
    });

    it.each([
      ['an empty body', {}],
      ['a body that is not an object', 'text'],
      ['no verify', { account: ACCOUNT, object: 'stock', object_id: '5001', action: 'changed', time: '1' }],
      ['no account', { object: 'stock', object_id: '5001', action: 'changed', time: '1', verify: 'x' }],
      ['non-string fields', { account: 1, object: 'stock', object_id: 5001, action: 'changed', time: 1, verify: 2 }],
    ])('%s -> 400 (TC-7.14)', async (_name, body) => {
      await t.http().post(URL_).send(body as object).expect(400);

      expect(await webhookRuns()).toHaveLength(0);
    });

    it('signed stock with unparsable data -> 200, nothing changed, no crash (TC-7.15)', async () => {
      const time = '1766400000';
      const data = 'not json';
      const { createHash } = await import('node:crypto');
      const verify = createHash('md5').update([ACCOUNT, 'stock', '5001', 'changed', data, time, SECRET].join(';')).digest('hex');

      await post({ account: ACCOUNT, object: 'stock', object_id: '5001', action: 'changed', data, time, verify }).expect(200);
      await new Promise((resolve) => setTimeout(resolve, 300));

      expect((await lot())?.quantity).toBe(10);
    });

    it('an unknown account -> 200 and a security log, nothing changed (TC-7.16)', async () => {
      const logs = captureLogs();
      try {
        await post(hook({ absolute: 6, account: 'nobody-here' })).expect(200);
      } finally {
        logs.restore();
      }

      expect(logs.lines.join('\n')).toMatch(/pos\.webhook\.(unknown_account|account_not_connected)/);
      expect(await webhookRuns()).toHaveLength(0);
      expect((await lot())?.quantity).toBe(10);
    });

    it('a disconnected account -> 200, nothing changed (TC-7.16)', async () => {
      await t.http().delete('/v1/venue/pos-connection').set(...bearer()).expect(204);

      await post(hook({ absolute: 6 })).expect(200);
      await new Promise((resolve) => setTimeout(resolve, 300));

      expect(await webhookRuns()).toHaveLength(0);
      expect((await lot())?.quantity).toBe(10);
    });

    it.each([['product'], ['dish'], ['transaction']])('a signed non-stock object "%s" -> 200, ignored (TC-7.17)', async (object) => {
      const { createHash } = await import('node:crypto');
      const time = '1766400000';
      const verify = createHash('md5').update([ACCOUNT, object, '101', 'changed', time, SECRET].join(';')).digest('hex');

      await post({ account: ACCOUNT, object, object_id: '101', action: 'changed', time, verify }).expect(200);
      await new Promise((resolve) => setTimeout(resolve, 200));

      expect(await webhookRuns()).toHaveLength(0);
      expect((await lot())?.quantity).toBe(10);
    });

    it('needs no authentication: no Authorization header is required (TC-7.18)', async () => {
      await post(hook({ absolute: 6 })).expect(200);
    });
  });

  describe('Redis unavailable (TC-9.3)', () => {
    it('answers 200 and leaves the run queued for pos-maintenance', async () => {
      const spy = jest.spyOn(t.app.get<PosImportQueue>(POS_IMPORT_QUEUE), 'enqueue').mockRejectedValue(new Error('Redis down'));
      try {
        await post(hook({ absolute: 6 })).expect(200);
      } finally {
        spy.mockRestore();
      }

      const runs = await webhookRuns();
      expect(runs).toHaveLength(1);
      expect(runs[0]?.status).toBe('queued');
    });
  });

  describe('secret not configured (TC-3.4)', () => {
    it('POSTER_APPLICATION_SECRET unset -> 404 and nothing is processed', async () => {
      const body = hook({ absolute: 6 });
      delete process.env.POSTER_APPLICATION_SECRET;
      const off = await createTestApp();
      try {
        await off.http().post(URL_).send(body).expect(404);
      } finally {
        await off.close();
        process.env.POSTER_APPLICATION_SECRET = SECRET;
      }

      expect(await webhookRuns()).toHaveLength(0);
      expect((await lot())?.quantity).toBe(10);
    });
  });

  describe('rate limit (TC-13.9)', () => {
    it('answers 429 after many requests from one IP', async () => {
      const statuses: number[] = [];
      for (let i = 0; i < 130; i += 1) {
        statuses.push((await t.http().post(URL_).send({ nonce: randomUUID() })).status);
      }

      expect(statuses).toContain(429);
      expect(statuses[0]).toBe(400);
    }, 60000);
  });
});
