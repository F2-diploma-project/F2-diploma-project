import { FakePoster, startFakePoster } from './support/fake-poster';
import { createTestApp, TestApp } from './support/test-app';
import { FAKE_POSTER_PORT } from './support/test-env';

const URL_ = '/v1/venue/pos-connection';
const IMPORTS = `${URL_}/imports`;
const ACCOUNT = 'cafe-zhyto';
const TOKEN = '686d9d17e7b4a2f11f3e1f3a9c1c1ea0:9f2b7a4c51d3';
const ALLOWED_CODES = ['token_rejected', 'pos_unavailable', 'internal_error'];

interface RunBody {
  id: string; kind: string; trigger: string; status: string;
  created: number; updated: number; skipped: number; floor_applied: number;
  error_code: string | null; warning_code: string | null;
  created_at: string; started_at: string | null; finished_at: string | null;
}

describe('POS import journal and "import now" (slice 3)', () => {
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
  const connect = (token = adminToken, account = ACCOUNT) =>
    t.http().put(URL_).set(...bearer(token)).send({ account, token: TOKEN });
  const finishAll = () => t.pool.query(`UPDATE pos_import_runs SET status = 'succeeded', finished_at = now() WHERE status IN ('queued','running')`);
  const post = (token = adminToken) => t.http().post(IMPORTS).set(...bearer(token));
  const journal = async (token = adminToken): Promise<RunBody[]> =>
    ((await t.http().get(IMPORTS).set(...bearer(token)).expect(200)).body as { items: RunBody[] }).items;
  const activeCount = async (): Promise<number> =>
    (await t.pool.query(`SELECT 1 FROM pos_import_runs WHERE venue_id = $1 AND status IN ('queued','running') AND kind <> 'webhook'`, [venueId])).rowCount ?? 0;

  describe('POST /v1/venue/pos-connection/imports', () => {
    it('202 with the id of a new queued stock run, trigger manual (TC-6.1)', async () => {
      await connect().expect(200);
      await finishAll();

      const response = await post().expect(202);

      const { id } = response.body as { id: string };
      expect(id).toMatch(/^[0-9a-f-]{36}$/);
      const row = await t.pool.query(`SELECT kind, trigger, status FROM pos_import_runs WHERE id = $1`, [id]);
      expect(row.rows[0]).toEqual({ kind: 'stock', trigger: 'manual', status: 'queued' });
      expect(await t.redis.llen('bull:pos-import:wait')).toBeGreaterThan(0);
    });

    it.each(['queued', 'running'])('while a run is %s: 202 with the same id, no new row (TC-6.2)', async (status) => {
      await connect().expect(200);
      await finishAll();
      const first = (await post().expect(202)).body as { id: string };
      await t.pool.query(`UPDATE pos_import_runs SET status = $2 WHERE id = $1`, [first.id, status]);

      const second = await post().expect(202);

      expect((second.body as { id: string }).id).toBe(first.id);
      expect((await t.pool.query(`SELECT 1 FROM pos_import_runs WHERE venue_id = $1`, [venueId])).rowCount).toBe(2);
    });

    it('right after connect the active menu run is returned (TC-6.2)', async () => {
      await connect().expect(200);
      const active = await t.pool.query<{ id: string }>(`SELECT id FROM pos_import_runs WHERE venue_id = $1`, [venueId]);

      const response = await post().expect(202);

      expect((response.body as { id: string }).id).toBe(active.rows[0]?.id);
    });

    it('5 concurrent POSTs leave exactly one active row (TC-6.4)', async () => {
      await connect().expect(200);
      await finishAll();

      const responses = await Promise.all(Array.from({ length: 5 }, () => post()));

      expect(responses.map((r) => r.status)).toEqual([202, 202, 202, 202, 202]);
      const ids = new Set(responses.map((r) => (r.body as { id: string }).id));
      expect(ids.size).toBe(1);
      expect(await activeCount()).toBe(1);
    });

    it('a new run can be started after the previous finished (TC-6.5)', async () => {
      await connect().expect(200);
      await finishAll();
      const first = (await post().expect(202)).body as { id: string };
      await finishAll();

      const second = (await post().expect(202)).body as { id: string };

      expect(second.id).not.toBe(first.id);
    });

    it('not connected gives 404 (TC-6.6)', async () => {
      await post().expect(404);
    });

    it('cashier gets 403, no token 401 (TC-6.7)', async () => {
      await connect().expect(200);
      await post(cashierToken).expect(403);
      await t.http().post(IMPORTS).expect(401);
    });

    it('does not create runs in another venue (TC-9.4)', async () => {
      await connect().expect(200);
      const other = await t.createVenue({ name: 'Інший' });
      await t.createStaff({ venueId: other, login: 'admin.other', role: 'admin' });
      const otherToken = (await t.login('admin.other')).access_token;

      await post(otherToken).expect(404);
    });
  });

  describe('GET /v1/venue/pos-connection/imports', () => {
    async function insertRun(i: number, extra: { status?: string; error_code?: string | null } = {}): Promise<string> {
      const result = await t.pool.query<{ id: string }>(
        `INSERT INTO pos_import_runs (venue_id, kind, trigger, status, error_code, idempotency_key, created_at, created, updated, skipped, floor_applied)
         VALUES ($1, 'stock', 'schedule', $2, $3, $4, now() - ($5 || ' minutes')::interval, 3, 1, 2, 4) RETURNING id`,
        [venueId, extra.status ?? 'succeeded', extra.error_code ?? null, `schedule:run-${String(i)}`, String(i)]);
      return result.rows[0]?.id ?? '';
    }

    it('empty journal gives an empty list (TC-6.1)', async () => {
      expect(await journal()).toEqual([]);
    });

    it('newest first, at most 20 (TC-6.4)', async () => {
      for (let i = 0; i < 25; i += 1) await insertRun(i);

      const items = await journal();

      expect(items).toHaveLength(20);
      const times = items.map((r) => Date.parse(r.created_at));
      expect([...times].sort((a, b) => b - a)).toEqual(times);
      const newest = await t.pool.query<{ id: string }>(`SELECT id FROM pos_import_runs WHERE venue_id = $1 ORDER BY created_at DESC LIMIT 1`, [venueId]);
      expect(items[0]?.id).toBe(newest.rows[0]?.id);
    });

    it('returns counters and snake_case fields (TC-6.4, 4.12)', async () => {
      await insertRun(1);

      const [run] = await journal();

      expect(run).toMatchObject({ kind: 'stock', trigger: 'schedule', status: 'succeeded', created: 3, updated: 1, skipped: 2, floor_applied: 4, error_code: null });
      expect(Object.keys(run ?? {})).toEqual(expect.arrayContaining(['id', 'created_at', 'started_at', 'finished_at', 'warning_code']));
    });

    it('error codes come only from the whitelist (TC-10.6)', async () => {
      await insertRun(1, { status: 'failed', error_code: 'pos_unavailable' });
      await insertRun(2, { status: 'failed', error_code: 'token_rejected' });
      await insertRun(3, { status: 'failed', error_code: `boom: token=${TOKEN} ECONNREFUSED` });

      const items = await journal();

      for (const run of items) expect(run.error_code === null || ALLOWED_CODES.includes(run.error_code)).toBe(true);
      expect(JSON.stringify(items)).not.toContain(TOKEN);
      expect(items.filter((r) => r.error_code !== null)).toHaveLength(3);
    });

    it('shows only the venue runs (TC-9.4)', async () => {
      await insertRun(1);
      const other = await t.createVenue({ name: 'Інший' });
      await t.createStaff({ venueId: other, login: 'admin.other', role: 'admin' });
      await t.pool.query(`INSERT INTO pos_import_runs (venue_id, kind, trigger, status, idempotency_key) VALUES ($1, 'menu', 'connect', 'succeeded', 'k')`, [other]);
      const otherToken = (await t.login('admin.other')).access_token;

      expect(await journal()).toHaveLength(1);
      expect(await journal(otherToken)).toHaveLength(1);
    });

    it('cashier gets 403 (TC-6.7, 9.1)', async () => {
      await t.http().get(IMPORTS).set(...bearer(cashierToken)).expect(403);
    });
  });
});
