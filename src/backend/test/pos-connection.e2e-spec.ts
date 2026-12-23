import { Logger } from '@nestjs/common';
import { Queue } from 'bullmq';
import type { Redis } from 'ioredis';
import { FakePoster, startFakePoster } from './support/fake-poster';
import { createTestApp, TestApp } from './support/test-app';
import { FAKE_POSTER_PORT } from './support/test-env';

const URL_ = '/v1/venue/pos-connection';
const ACCOUNT = 'cafe-zhyto';
const TOKEN = '686d9d17e7b4a2f11f3e1f3a9c1c1ea0:9f2b7a4c51d3';
const TOKEN_2 = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa:bbbbbbbbbbbb';

interface ErrorBody { code: string; message: string }
interface ConnBody { account: string; status: string; import_time: string; pickup_from: string; pickup_to: string; publish_immediately: boolean; version: number }

describe('POS connection management (slice 3)', () => {
  let t: TestApp;
  let poster: FakePoster;
  let queue: Queue;
  let queueConnection: Redis;
  let venueId: string;
  let adminToken: string;
  let cashierToken: string;

  beforeAll(async () => {
    poster = await startFakePoster(FAKE_POSTER_PORT);
    t = await createTestApp();
    queueConnection = t.redis.duplicate({ maxRetriesPerRequest: null });
    queue = new Queue('pos-import', { connection: queueConnection });
  });

  afterAll(async () => {
    await queue.close();
    queueConnection.disconnect(); // a Queue does not close a connection it was given
    await t.close();
    await poster.close();
  });

  beforeEach(async () => {
    await t.reset();
    poster.reset();
    poster.validTokens.add(TOKEN);
    poster.validTokens.add(TOKEN_2);
    venueId = await t.createVenue();
    await t.createStaff({ venueId, login: 'admin.maria', role: 'admin' });
    await t.createStaff({ venueId, login: 'cashier.olena', role: 'cashier' });
    adminToken = (await t.login('admin.maria')).access_token;
    cashierToken = (await t.login('cashier.olena')).access_token;
  });

  const bearer = (token: string): [string, string] => ['Authorization', `Bearer ${token}`];
  const connect = (body: Record<string, unknown> = { account: ACCOUNT, token: TOKEN }, token = adminToken) =>
    t.http().put(URL_).set(...bearer(token)).send(body);
  const settings = (body: Record<string, unknown>, token = adminToken) => t.http().put(URL_).set(...bearer(token)).send(body);
  const schedulerFor = async (id: string) => (await queue.getJobSchedulers()).find((s) => s.key === `pos-import:${id}`);

  function captureLogs(): { lines: string[]; restore: () => void } {
    const lines: string[] = [];
    const spies = (['log', 'warn', 'error'] as const).map((l) =>
      jest.spyOn(Logger.prototype, l).mockImplementation((...args: unknown[]) => { lines.push(args.map(String).join(' ')); }),
    );
    return { lines, restore: () => { spies.forEach((s) => { s.mockRestore(); }); } };
  }

  describe('schedule', () => {
    it('first connect creates the scheduler pos-import:<venueId> at 21:00 in the venue timezone (TC-1.2, 2.1)', async () => {
      await connect().expect(200);

      const scheduler = await schedulerFor(venueId);
      expect(scheduler).toBeDefined();
      expect(scheduler?.tz).toBe('Europe/Kyiv');
      expect(scheduler?.pattern).toBe('0 21 * * *');
    });

    it('uses the timezone of the venue, not a fixed one (TC-2.1)', async () => {
      const other = await t.createVenue({ name: 'Інший', timezone: 'Europe/Warsaw' });
      await t.createStaff({ venueId: other, login: 'admin.pl', role: 'admin' });
      const token = (await t.login('admin.pl')).access_token;
      poster.accounts.set(TOKEN_2, 'cafe-pl');
      await connect({ account: 'cafe-pl', token: TOKEN_2 }, token).expect(200);

      expect((await schedulerFor(other))?.tz).toBe('Europe/Warsaw');
    });

    it('PUT without a key updates the settings and the scheduler (TC-2.3)', async () => {
      await connect().expect(200);

      const response = await settings({ import_time: '20:15', pickup_from: '20:30', pickup_to: '21:45', publish_immediately: false }).expect(200);

      expect(response.body as ConnBody).toMatchObject({ account: ACCOUNT, status: 'connected', import_time: '20:15', pickup_from: '20:30', pickup_to: '21:45', publish_immediately: false });
      const scheduler = await schedulerFor(venueId);
      expect(scheduler?.pattern).toBe('15 20 * * *');
      expect(scheduler?.tz).toBe('Europe/Kyiv');
      const stored = await t.pool.query<{ import_time: string; publish_immediately: boolean }>(
        `SELECT import_time::text, publish_immediately FROM pos_connections WHERE venue_id = $1`, [venueId]);
      expect(stored.rows[0]).toEqual({ import_time: '20:15:00', publish_immediately: false });
    });

    it('a settings update does not call Poster or queue a run (TC-2.3)', async () => {
      await connect().expect(200);
      poster.requests.length = 0;
      await settings({ import_time: '19:00' }).expect(200);

      expect(poster.requests).toHaveLength(0);
      const runs = await t.pool.query(`SELECT 1 FROM pos_import_runs WHERE venue_id = $1`, [venueId]);
      expect(runs.rowCount).toBe(1);
    });

    it.each([
      ['pickup_to equal to pickup_from', { pickup_from: '21:30', pickup_to: '21:30' }],
      ['pickup_to before pickup_from', { pickup_from: '22:30', pickup_to: '21:30' }],
      ['a bad import_time', { import_time: '25:00' }],
      ['an import_time that is not HH:MM', { import_time: 'evening' }],
      ['a non-boolean publish_immediately', { publish_immediately: 'yes' }],
    ])('rejects %s with 400 VALIDATION_ERROR and changes nothing (TC-2.4, 2.5)', async (_l, body) => {
      await connect().expect(200);
      const before = await t.pool.query(`SELECT import_time, pickup_from, pickup_to, publish_immediately, version FROM pos_connections`);

      const response = await settings(body).expect(400);

      expect((response.body as ErrorBody).code).toBe('VALIDATION_ERROR');
      const after = await t.pool.query(`SELECT import_time, pickup_from, pickup_to, publish_immediately, version FROM pos_connections`);
      expect(after.rows).toEqual(before.rows);
    });

    it('a window that conflicts only with the stored value is rejected (TC-2.5)', async () => {
      await connect().expect(200);
      await settings({ pickup_to: '21:00' }).expect(400);
    });

    it('settings update of a venue that is not connected gives 404 (TC-2.6)', async () => {
      await settings({ import_time: '20:00' }).expect(404);
    });

    it('GET shows the settings (TC-2.7)', async () => {
      await connect().expect(200);
      const response = await t.http().get(URL_).set(...bearer(adminToken)).expect(200);
      expect(response.body as ConnBody).toMatchObject({ import_time: '21:00', pickup_from: '21:30', pickup_to: '22:30', publish_immediately: true });
    });

    it('GET exposes last_failed_run_id and last_warning_run_id, null by default (TC-8.6)', async () => {
      await connect().expect(200);
      const response = await t.http().get(URL_).set(...bearer(adminToken)).expect(200);
      expect(response.body).toMatchObject({ last_failed_run_id: null, last_warning_run_id: null });
    });

    it('GET returns the ids of the last failed and warning runs (TC-8.6)', async () => {
      await connect().expect(200);
      const run = await t.pool.query<{ id: string }>(
        `INSERT INTO pos_import_runs (venue_id, kind, trigger, status, error_code, idempotency_key)
         VALUES ($1, 'stock', 'schedule', 'failed', 'pos_unavailable', 'schedule:2026-12-21') RETURNING id`, [venueId]);
      const warn = await t.pool.query<{ id: string }>(
        `INSERT INTO pos_import_runs (venue_id, kind, trigger, status, warning_code, idempotency_key)
         VALUES ($1, 'webhook', 'webhook', 'succeeded', 'discrepancy', 'webhook:abc') RETURNING id`, [venueId]);
      await t.pool.query(`UPDATE pos_connections SET last_failed_run_id = $2, last_warning_run_id = $3 WHERE venue_id = $1`, [venueId, run.rows[0]?.id, warn.rows[0]?.id]);

      const response = await t.http().get(URL_).set(...bearer(adminToken)).expect(200);

      expect(response.body).toMatchObject({ last_failed_run_id: run.rows[0]?.id, last_warning_run_id: warn.rows[0]?.id });
    });
  });

  describe('replacing the key and connect errors', () => {
    it('a new valid key replaces the old one and queues a menu import (TC-1.3)', async () => {
      await connect().expect(200);
      const before = await t.pool.query<{ c: Buffer }>(`SELECT token_ciphertext AS c FROM pos_connections`);

      await connect({ account: ACCOUNT, token: TOKEN_2 }).expect(200);

      const after = await t.pool.query<{ c: Buffer }>(`SELECT token_ciphertext AS c FROM pos_connections`);
      expect(after.rowCount).toBe(1);
      expect(after.rows[0]?.c.equals(before.rows[0]?.c ?? Buffer.alloc(0))).toBe(false);
      expect(poster.requests.some((r) => r.query.token === TOKEN_2)).toBe(true);
    });

    it('Poster error 11 on connect: 400, nothing saved, pos.token_rejected logged (TC-1.4)', async () => {
      poster.validTokens.clear();
      const log = captureLogs();
      try {
        const response = await connect().expect(400);
        expect((response.body as ErrorBody).code).toBe('VALIDATION_ERROR');
      } finally { log.restore(); }

      expect(log.lines.some((l) => l.includes('pos.token_rejected'))).toBe(true);
      expect(log.lines.join('\n')).not.toContain(TOKEN);
      expect((await t.pool.query(`SELECT 1 FROM pos_connections`)).rowCount).toBe(0);
      expect(await schedulerFor(venueId)).toBeUndefined();
    });

    it('error 11 on a key replacement leaves the old connection unchanged (TC-1.5)', async () => {
      await connect().expect(200);
      const before = await t.pool.query(`SELECT token_ciphertext, token_nonce, version, status FROM pos_connections`);
      poster.validTokens.delete(TOKEN_2);

      await connect({ account: ACCOUNT, token: TOKEN_2 }).expect(400);

      const after = await t.pool.query(`SELECT token_ciphertext, token_nonce, version, status FROM pos_connections`);
      expect(after.rows).toEqual(before.rows);
    });

    it('Poster down: 503 and nothing saved (TC-1.6)', async () => {
      await poster.close();
      try {
        const response = await connect().expect(503);
        expect((response.body as ErrorBody).code).toBeDefined();
        expect((await t.pool.query(`SELECT 1 FROM pos_connections`)).rowCount).toBe(0);
      } finally {
        poster = await startFakePoster(FAKE_POSTER_PORT);
      }
    });

    it('an account that is connected to another venue gives 409 and changes nothing (TC-1.7)', async () => {
      const other = await t.createVenue({ name: 'Інший' });
      await t.createStaff({ venueId: other, login: 'admin.other', role: 'admin' });
      const otherToken = (await t.login('admin.other')).access_token;
      await connect({ account: ACCOUNT, token: TOKEN }, otherToken).expect(200);

      const response = await connect({ account: ACCOUNT, token: TOKEN }).expect(409);

      expect((response.body as ErrorBody).code).toEqual(expect.any(String));
      expect((await t.pool.query(`SELECT 1 FROM pos_connections WHERE venue_id = $1`, [venueId])).rowCount).toBe(0);
    });

    it('a key of another Poster account: 400 account_mismatch, nothing saved, nothing queued (Gate 3)', async () => {
      poster.accounts.set(TOKEN_2, 'pekarnia-insha');
      const log = captureLogs();
      let body: { code: string; details?: { fields?: { field: string; issue: string }[] } };
      try {
        body = (await connect({ account: ACCOUNT, token: TOKEN_2 }).expect(400)).body as typeof body;
      } finally { log.restore(); }

      expect(body.code).toBe('VALIDATION_ERROR');
      expect(body.details?.fields).toEqual([{ field: 'account', issue: 'account_mismatch' }]);
      expect(poster.requests.some((r) => r.method === 'settings.getAllSettings' && r.query.token === TOKEN_2)).toBe(true);
      expect(log.lines.some((l) => l.includes('pos.account_mismatch'))).toBe(true);
      expect(log.lines.join('\n')).not.toContain(TOKEN_2);
      expect((await t.pool.query(`SELECT 1 FROM pos_connections`)).rowCount).toBe(0);
      expect((await t.pool.query(`SELECT 1 FROM pos_import_runs`)).rowCount).toBe(0);
      expect(await schedulerFor(venueId)).toBeUndefined();
    });

    it('a key of another account does not change an existing connection (Gate 3)', async () => {
      await connect().expect(200);
      const before = await t.pool.query(`SELECT account, token_ciphertext, version FROM pos_connections`);
      poster.accounts.set(TOKEN_2, 'pekarnia-sosed');

      await connect({ account: 'cafe-new', token: TOKEN_2 }).expect(400);

      expect((await t.pool.query(`SELECT account, token_ciphertext, version FROM pos_connections`)).rows).toEqual(before.rows);
    });

    it('stores the account Poster confirmed for the key (typed as the full address)', async () => {
      poster.accounts.set(TOKEN_2, 'Cafe-Zhyto');

      const response = await connect({ account: 'https://cafe-zhyto.joinposter.com/', token: TOKEN_2 }).expect(200);

      expect((response.body as ConnBody).account).toBe(ACCOUNT);
      expect((await t.pool.query(`SELECT account FROM pos_connections`)).rows).toEqual([{ account: ACCOUNT }]);
    });

    it('Poster down while reading the account: 503 and nothing saved', async () => {
      poster.failNext = 1;
      poster.failOnly = 'settings.getAllSettings';

      await connect().expect(503);

      expect((await t.pool.query(`SELECT 1 FROM pos_connections`)).rowCount).toBe(0);
    });

    it('changing the account clears external_id of pos items (TC-1.8)', async () => {
      await connect().expect(200);
      const category = await t.pool.query<{ id: string }>(`INSERT INTO categories (venue_id, name) VALUES ($1, 'К') RETURNING id`, [venueId]);
      await t.pool.query(
        `INSERT INTO menu_items (venue_id, category_id, name, base_price_minor, source, external_id) VALUES ($1, $2, 'Борщ', 9500, 'pos', '102')`,
        [venueId, category.rows[0]?.id]);

      poster.accounts.set(TOKEN_2, 'cafe-new');
      await connect({ account: 'cafe-new', token: TOKEN_2 }).expect(200);

      const items = await t.pool.query<{ external_id: string | null; source: string }>(`SELECT external_id, source FROM menu_items WHERE venue_id = $1`, [venueId]);
      expect(items.rows.every((r) => r.source === 'manual' ? true : r.external_id === null)).toBe(true);
      expect(items.rows.some((r) => r.external_id === '102')).toBe(false);
    });
  });

  describe('DELETE /v1/venue/pos-connection', () => {
    async function seedPosItem(): Promise<void> {
      const category = await t.pool.query<{ id: string }>(`INSERT INTO categories (venue_id, name) VALUES ($1, 'К') RETURNING id`, [venueId]);
      await t.pool.query(
        `INSERT INTO menu_items (venue_id, category_id, name, base_price_minor, source, external_id) VALUES ($1, $2, 'Борщ', 9500, 'pos', '102')`,
        [venueId, category.rows[0]?.id]);
    }

    it('204: row gone, items pos -> manual, scheduler removed (TC-3.1, 3.2)', async () => {
      await connect().expect(200);
      await seedPosItem();
      expect(await schedulerFor(venueId)).toBeDefined();

      await t.http().delete(URL_).set(...bearer(adminToken)).expect(204);

      expect((await t.pool.query(`SELECT 1 FROM pos_connections WHERE venue_id = $1`, [venueId])).rowCount).toBe(0);
      const items = await t.pool.query<{ source: string }>(`SELECT source FROM menu_items WHERE venue_id = $1`, [venueId]);
      expect(items.rows).toEqual([{ source: 'manual' }]);
      expect(await schedulerFor(venueId)).toBeUndefined();
      await t.http().get(URL_).set(...bearer(adminToken)).expect(404);
    });

    it('removes delayed and waiting jobs of this venue only (TC-3.5)', async () => {
      await connect().expect(200);
      const other = await t.createVenue({ name: 'Інший' });
      await t.createStaff({ venueId: other, login: 'admin.other', role: 'admin' });
      const otherToken = (await t.login('admin.other')).access_token;
      poster.accounts.set(TOKEN_2, 'cafe-other');
      await connect({ account: 'cafe-other', token: TOKEN_2 }, otherToken).expect(200);
      const jobsOf = async (id: string) =>
        (await queue.getJobs(['waiting', 'delayed', 'prioritized'])).filter((j) => (j.data as { venueId?: string }).venueId === id);
      expect((await jobsOf(venueId)).length).toBeGreaterThan(0);

      await t.http().delete(URL_).set(...bearer(adminToken)).expect(204);

      expect(await jobsOf(venueId)).toHaveLength(0);
      expect((await jobsOf(other)).length).toBeGreaterThan(0);
      expect(await schedulerFor(other)).toBeDefined();
    });

    it('logs pos.disconnected without the token (TC-3.6)', async () => {
      await connect().expect(200);
      const log = captureLogs();
      try { await t.http().delete(URL_).set(...bearer(adminToken)).expect(204); } finally { log.restore(); }

      expect(log.lines.some((l) => l.includes('pos.disconnected') && l.includes(venueId))).toBe(true);
      expect(log.lines.join('\n')).not.toContain(TOKEN);
    });

    it('not connected gives 404 (TC-3.7)', async () => {
      await t.http().delete(URL_).set(...bearer(adminToken)).expect(404);
    });

    it('a venue can connect again after disconnecting (TC-3.10)', async () => {
      await connect().expect(200);
      await t.http().delete(URL_).set(...bearer(adminToken)).expect(204);
      await t.pool.query(`UPDATE pos_import_runs SET status = 'succeeded' WHERE venue_id = $1`, [venueId]);

      await connect().expect(200);

      expect(await schedulerFor(venueId)).toBeDefined();
    });
  });

  describe('access', () => {
    it.each([
      ['get', 'GET', undefined],
      ['put', 'PUT', { account: ACCOUNT, token: TOKEN }],
      ['settings', 'PUT', { import_time: '20:00' }],
      ['delete', 'DELETE', undefined],
    ])('cashier gets 403 on %s (TC-9.1)', async (_l, method, body) => {
      const req = t.http()[method.toLowerCase() as 'get' | 'put' | 'delete'](URL_).set(...bearer(cashierToken));
      await (body ? req.send(body) : req).expect(403);
    });

    it('cashier gets 403 on the imports routes (TC-9.1)', async () => {
      await t.http().get(`${URL_}/imports`).set(...bearer(cashierToken)).expect(403);
      await t.http().post(`${URL_}/imports`).set(...bearer(cashierToken)).expect(403);
    });

    it('401 without a token (TC-9.1)', async () => {
      await t.http().delete(URL_).expect(401);
    });

    it('another venue cannot see or delete the connection (TC-9.4-9.6)', async () => {
      await connect().expect(200);
      const other = await t.createVenue({ name: 'Інший' });
      await t.createStaff({ venueId: other, login: 'admin.other', role: 'admin' });
      const otherToken = (await t.login('admin.other')).access_token;

      await t.http().get(URL_).set(...bearer(otherToken)).expect(404);
      await t.http().delete(URL_).set(...bearer(otherToken)).expect(404);
      await settings({ import_time: '10:00' }, otherToken).expect(404);

      expect((await t.pool.query(`SELECT 1 FROM pos_connections WHERE venue_id = $1`, [venueId])).rowCount).toBe(1);
      expect(await schedulerFor(venueId)).toBeDefined();
    });
  });
});
