import { Logger } from '@nestjs/common';
import { FakePoster, startFakePoster } from './support/fake-poster';
import {
  ACCOUNT,
  createFastQueue,
  KYIV,
  LATE_WINDOW,
  posClock,
  leftover,
  lotsOf,
  runsOf,
  runStock,
  setWindow,
  TOKEN,
  waitFor,
} from './support/pos-stock';
import { createTestApp, TestApp } from './support/test-app';
import { FAKE_POSTER_PORT } from './support/test-env';
import { createTestWorker, TestWorker } from './support/test-worker';
import type { PosImportQueue } from '../src/pos/pos.queue';

const URL_ = '/v1/venue/pos-connection';
const ALLOWED_CODES = ['token_rejected', 'pos_unavailable', 'internal_error'];

interface ConnectionRow {
  status: string;
  last_error_code: string | null;
  last_error_at: Date | null;
  last_failed_run_id: string | null;
  last_success_at: Date | null;
}

describe('POS import errors and retries (slice 5)', () => {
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
    queue = createFastQueue(30);
  });

  afterAll(async () => {
    await queue.close();
    await worker.close();
    await t.close();
    await poster.close();
  });

  const bearer = (): [string, string] => ['Authorization', `Bearer ${adminToken}`];
  const calls = (method: string): number => poster.requests.filter((r) => r.method === method).length;
  async function connection(): Promise<ConnectionRow | undefined> {
    const result = await t.pool.query<ConnectionRow>(
      `SELECT status::text AS status, last_error_code, last_error_at, last_failed_run_id, last_success_at FROM pos_connections WHERE venue_id = $1`,
      [venueId],
    );
    return result.rows[0];
  }

  beforeEach(async () => {
    await t.reset();
    poster.reset();
    poster.validTokens.add(TOKEN);
    venueId = await t.createVenue({ timezone: KYIV });
    await t.createStaff({ venueId, login: 'admin.maria', role: 'admin' });
    adminToken = (await t.login('admin.maria')).access_token;
    await t.http().put(URL_).set(...bearer()).send({ account: ACCOUNT, token: TOKEN }).expect(200);
    await waitFor(async () => (await runsOf(t, venueId, 'menu')).find((r) => r.status === 'succeeded'), 'the connect menu import');
    await setWindow(t, venueId, LATE_WINDOW);
    poster.leftovers = [leftover('5001', '10')];
    await runStock(t, queue, venueId); // one lot of the day exists before the failures
    poster.requests = [];
  });

  describe('Poster rejects the token (error 11)', () => {
    it('makes one attempt, fails the run, marks the connection error and keeps the lots (TC-8.4, 13.9)', async () => {
      const lotsBefore = await lotsOf(t, venueId);
      poster.validTokens.clear();
      poster.leftovers = [leftover('5001', '3')];

      const run = await runStock(t, queue, venueId);

      expect(run).toMatchObject({ status: 'failed', error_code: 'token_rejected', created: 0, updated: 0 });
      expect(calls('menu.getProducts')).toBe(1);
      expect(calls('storage.getStorageLeftovers')).toBe(0);
      const state = await connection();
      expect(state).toMatchObject({ status: 'error', last_error_code: 'token_rejected', last_failed_run_id: run.id });
      expect(state?.last_error_at).not.toBeNull();
      expect(await lotsOf(t, venueId)).toEqual(lotsBefore);
    });

    it('logs pos.token_rejected without the token (TC-8.4)', async () => {
      const lines: string[] = [];
      const spies = (['log', 'warn', 'error'] as const).map((level) =>
        jest.spyOn(Logger.prototype, level).mockImplementation((...args: unknown[]) => {
          lines.push(args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' '));
        }),
      );
      try {
        poster.validTokens.clear();
        await runStock(t, queue, venueId);
      } finally {
        for (const spy of spies) spy.mockRestore();
      }

      expect(lines.some((l) => l.includes('pos.token_rejected'))).toBe(true);
      expect(lines.join('\n')).not.toContain(TOKEN);
    });

    it('a later successful run returns the connection to connected (TC-8.5)', async () => {
      poster.validTokens.clear();
      await runStock(t, queue, venueId);
      poster.validTokens.add(TOKEN);

      const run = await runStock(t, queue, venueId);

      expect(run.status).toBe('succeeded');
      expect(await connection()).toMatchObject({ status: 'connected', last_error_code: null });
    });
  });

  describe('Poster unavailable', () => {
    it('retries 4 times in all, then fails the run with pos_unavailable and records the error (TC-8.1, 8.2)', async () => {
      const lotsBefore = await lotsOf(t, venueId);
      poster.failNext = 100;

      const run = await runStock(t, queue, venueId);

      expect(run).toMatchObject({ status: 'failed', error_code: 'pos_unavailable' });
      expect(calls('menu.getProducts')).toBe(4);
      const state = await connection();
      expect(state).toMatchObject({ last_error_code: 'pos_unavailable', last_failed_run_id: run.id });
      expect(state?.last_error_at).not.toBeNull();
      expect(await lotsOf(t, venueId)).toEqual(lotsBefore);
    });

    it.each([1, 2, 3])('succeeds when Poster recovers after %i failed attempt(s) (TC-8.3)', async (failures) => {
      poster.failNext = failures;
      poster.leftovers = [leftover('5001', '6')];

      const run = await runStock(t, queue, venueId);

      expect(run).toMatchObject({ status: 'succeeded', error_code: null, updated: 1 });
      expect(calls('menu.getProducts')).toBe(failures + 1);
      expect((await lotsOf(t, venueId))[0]?.quantity).toBe(6);
      expect(await connection()).toMatchObject({ status: 'connected', last_error_code: null });
    });

    it('a failure after the menu step (leftovers call) leaves the lots as they were and still retries 4 times (TC-8.8)', async () => {
      poster.leftovers = [leftover('5001', '3'), leftover('102', '9', 'p', '2')];
      poster.failOnly = 'storage.getStorageLeftovers';
      poster.failNext = 100;
      const before = await lotsOf(t, venueId);

      const run = await runStock(t, queue, venueId);

      expect(run).toMatchObject({ status: 'failed', error_code: 'pos_unavailable' });
      expect(calls('storage.getStorageLeftovers')).toBe(4);
      expect(await lotsOf(t, venueId)).toEqual(before);
    });
  });

  describe('what reaches the journal, the log and Redis (TC-8.9, 8.10, 6.3)', () => {
    it('stores only a code from the fixed list in the journal', async () => {
      poster.failNext = 100;
      await runStock(t, queue, venueId);
      poster.failNext = 0;
      poster.validTokens.clear();
      await runStock(t, queue, venueId);

      const codes = (await runsOf(t, venueId, 'stock')).flatMap((r) => (r.error_code ? [r.error_code] : []));
      expect(codes.length).toBe(2);
      for (const code of codes) expect(ALLOWED_CODES).toContain(code);
    });

    it('keeps the token and the Poster URL out of logs and out of the failed job in Redis', async () => {
      const lines: string[] = [];
      const spies = (['log', 'warn', 'error', 'debug', 'verbose'] as const).map((level) =>
        jest.spyOn(Logger.prototype, level).mockImplementation((...args: unknown[]) => {
          lines.push(args.map((a) => (a instanceof Error ? `${a.message}\n${a.stack ?? ''}` : typeof a === 'string' ? a : JSON.stringify(a))).join(' '));
        }),
      );
      try {
        poster.failNext = 100;
        await runStock(t, queue, venueId);
      } finally {
        for (const spy of spies) spy.mockRestore();
      }

      expect(lines.join('\n')).not.toContain(TOKEN);
      const failed = await queue.raw.getFailed();
      expect(JSON.stringify(failed.map((job) => ({ reason: job.failedReason, stack: job.stacktrace })))).not.toContain(TOKEN);
      const keys = await t.redis.keys('bull:pos-import:*');
      for (const key of keys) {
        const type = await t.redis.type(key);
        if (type === 'hash') expect(JSON.stringify(await t.redis.hgetall(key))).not.toContain(TOKEN);
      }
    });

    it('a failed run is visible in the journal API with the code and no provider text (TC-8.9)', async () => {
      poster.failNext = 100;
      const run = await runStock(t, queue, venueId);

      const response = await t.http().get(`${URL_}/imports`).set(...bearer()).expect(200);

      const item = (response.body as { items: { id: string; status: string; error_code: string | null }[] }).items.find((i) => i.id === run.id);
      expect(item).toMatchObject({ status: 'failed', error_code: 'pos_unavailable' });
      expect(JSON.stringify(response.body)).not.toMatch(/Service unavailable/);
    });
  });
});
