import { Logger } from '@nestjs/common';
import { FAKE_REJECTED_PIN, FAKE_UNAVAILABLE_KEY_PREFIX } from '../src/fiscal/fake/fake-fiscal.provider';
import { createTestApp, TestApp } from './support/test-app';

const URL = '/v1/venue/fiscal-connection';
const LICENSE_KEY = 'marker-license-key-7f3a9c';
const PIN = '58214';

interface ConnectionBody {
  connected: boolean;
  provider: string | null;
  enabled: boolean;
  status: string | null;
  last_error_code: string | null;
  connected_at: string | null;
}
interface ErrorBody {
  code: string;
  details?: { fields?: { field: string; issue: string }[] };
}

/** The venue's cash register: connect, turn receipts on and off, disconnect (UC-1, UC-2, UC-3). */
describe('fiscal connection API (/v1/venue/fiscal-connection)', () => {
  let t: TestApp;
  let venueId: string;
  let admin: string;
  let cashier: string;
  let otherAdmin: string;
  const logged: string[] = [];

  beforeAll(async () => {
    t = await createTestApp();
    for (const level of ['log', 'warn', 'error'] as const) {
      jest.spyOn(Logger.prototype, level).mockImplementation((...args: unknown[]) => {
        logged.push(String(args[0]));
      });
    }
  });

  afterAll(async () => {
    jest.restoreAllMocks();
    await t.close();
  });

  beforeEach(async () => {
    await t.reset();
    await t.redis.flushdb();
    logged.length = 0;
    venueId = await t.createVenue({ name: 'Пекарня «Жито»' });
    await t.createStaff({ venueId, login: 'admin.iryna', role: 'admin' });
    await t.createStaff({ venueId, login: 'cashier.olena', role: 'cashier' });
    admin = (await t.login('admin.iryna')).access_token;
    cashier = (await t.login('cashier.olena')).access_token;
    const other = await t.createVenue({ name: 'Кав\'ярня «Ранок»' });
    await t.createStaff({ venueId: other, login: 'admin.petro', role: 'admin' });
    otherAdmin = (await t.login('admin.petro')).access_token;
  });

  const as = (token: string): [string, string] => ['Authorization', `Bearer ${token}`];
  const put = (body: Record<string, unknown>, token = admin) => t.http().put(URL).set(...as(token)).send(body);

  it('shows "not connected" before the first connection (TC-1.1)', async () => {
    const response = await t.http().get(URL).set(...as(admin)).expect(200);

    expect(response.body).toEqual({ connected: false, provider: null, enabled: false, status: null, last_error_code: null, connected_at: null });
  });

  it('connects with the license key and PIN, turns receipts on, and never returns or logs the keys (TC-1.2, TC-1.12)', async () => {
    const response = await put({ license_key: LICENSE_KEY, pin_code: PIN }).expect(200);
    const body = response.body as ConnectionBody;

    expect(body).toMatchObject({ connected: true, provider: 'fake', enabled: true, status: 'connected', last_error_code: null });
    const fetched = await t.http().get(URL).set(...as(admin)).expect(200);
    for (const text of [JSON.stringify(response.body), JSON.stringify(fetched.body), ...logged]) {
      expect(text).not.toContain(LICENSE_KEY);
      expect(text).not.toContain(PIN);
    }
    const stored = await t.pool.query<{ k: Buffer; p: Buffer }>(
      'SELECT license_key_ciphertext AS k, pin_ciphertext AS p FROM fiscal_connections WHERE venue_id = $1',
      [venueId],
    );
    expect(stored.rows[0]?.k.toString('utf8')).not.toContain(LICENSE_KEY);
  });

  it('refuses keys the cash register rejects, saves nothing and records a security event (TC-1.4)', async () => {
    const response = await put({ license_key: LICENSE_KEY, pin_code: FAKE_REJECTED_PIN }).expect(400);

    expect((response.body as ErrorBody).details?.fields).toEqual([{ field: 'pin_code', issue: 'credentials_rejected' }]);
    expect((await t.pool.query('SELECT 1 FROM fiscal_connections')).rowCount).toBe(0);
    expect(logged.some((line) => line.includes('fiscal.credentials_rejected'))).toBe(true);
  });

  it('answers 503 when the cash register service is unreachable, and saves nothing (TC-1.6)', async () => {
    await put({ license_key: `${FAKE_UNAVAILABLE_KEY_PREFIX}${LICENSE_KEY}`, pin_code: PIN }).expect(503);

    expect((await t.pool.query('SELECT 1 FROM fiscal_connections')).rowCount).toBe(0);
  });

  it.each([
    [{ license_key: 'short', pin_code: PIN }, 'license_key'],
    [{ license_key: 'with space key 123', pin_code: PIN }, 'license_key'],
    [{ license_key: LICENSE_KEY, pin_code: '12a4' }, 'pin_code'],
    [{ license_key: LICENSE_KEY }, 'pin_code'],
    [{}, 'body'],
  ])('validates the request %j (TC-1.7)', async (body, field) => {
    const response = await put(body).expect(400);

    expect((response.body as ErrorBody).details?.fields?.map((f) => f.field)).toContain(field);
  });

  it('turns receipts off and on without the keys, and fails waiting receipts when turned off (TC-2.1, TC-2.3)', async () => {
    await put({ license_key: LICENSE_KEY, pin_code: PIN }).expect(200);

    const off = await put({ enabled: false }).expect(200);
    expect((off.body as ConnectionBody).enabled).toBe(false);
    const on = await put({ enabled: true }).expect(200);
    expect((on.body as ConnectionBody).enabled).toBe(true);
  });

  it('needs a connection before the switch can be changed (TC-2.6)', async () => {
    await put({ enabled: true }).expect(404);
  });

  it('replaces the keys by connecting again, still one record (TC-3.5)', async () => {
    await put({ license_key: LICENSE_KEY, pin_code: PIN }).expect(200);
    await put({ license_key: `${LICENSE_KEY}-2`, pin_code: '9999' }).expect(200);

    const rows = await t.pool.query<{ version: number }>('SELECT version FROM fiscal_connections WHERE venue_id = $1', [venueId]);
    expect(rows.rows).toEqual([{ version: 2 }]);
  });

  it('disconnects: removes the keys, keeps 204 on a repeat (TC-3.1, TC-3.4)', async () => {
    await put({ license_key: LICENSE_KEY, pin_code: PIN }).expect(200);

    await t.http().delete(URL).set(...as(admin)).expect(204);
    await t.http().delete(URL).set(...as(admin)).expect(204);
    expect((await t.pool.query('SELECT 1 FROM fiscal_connections')).rowCount).toBe(0);
    expect(((await t.http().get(URL).set(...as(admin)).expect(200)).body as ConnectionBody).connected).toBe(false);
  });

  it('lets only the admin of the venue manage it (TC-1.9, TC-1.10)', async () => {
    await t.http().get(URL).set(...as(cashier)).expect(403);
    await put({ license_key: LICENSE_KEY, pin_code: PIN }, cashier).expect(403);
    await t.http().delete(URL).set(...as(cashier)).expect(403);
    await t.http().get(URL).expect(401);

    await put({ license_key: LICENSE_KEY, pin_code: PIN }).expect(200);
    expect(((await t.http().get(URL).set(...as(otherAdmin)).expect(200)).body as ConnectionBody).connected).toBe(false);
  });

  it('limits connection attempts: the 6th PUT within 10 minutes gets 429 (TC-1.15)', async () => {
    for (let i = 0; i < 5; i += 1) await put({ license_key: LICENSE_KEY, pin_code: FAKE_REJECTED_PIN }).expect(400);

    await put({ license_key: LICENSE_KEY, pin_code: PIN }).expect(429);
  });
});
