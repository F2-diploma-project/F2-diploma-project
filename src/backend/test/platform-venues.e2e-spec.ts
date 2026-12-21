import { PasswordHasher } from '../src/auth/password-hasher';
import { createOperator, SetupError } from '../src/platform/platform-setup';
import { createTestApp, TEST_PASSWORD, TestApp } from './support/test-app';

const OPERATOR_PASSWORD = 'operator-secret-pass';

function claimsOf(accessToken: string): Record<string, unknown> {
  const payload = accessToken.split('.')[1] ?? '';
  return JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as Record<string, unknown>;
}

describe('Platform operator: role, login and venue list', () => {
  let t: TestApp;
  let hasher: PasswordHasher;

  beforeAll(async () => {
    t = await createTestApp();
    hasher = t.app.get(PasswordHasher);
  });

  afterAll(async () => {
    await t.close();
  });

  beforeEach(async () => {
    await t.reset();
  });

  async function operatorToken(): Promise<string> {
    await createOperator(t.pool, hasher, { login: 'operator.ira', displayName: 'Ірина', password: OPERATOR_PASSWORD });
    return (await t.login('operator.ira', OPERATOR_PASSWORD)).access_token;
  }

  describe('database invariant', () => {
    it('rejects an operator that belongs to a venue', async () => {
      const venueId = await t.createVenue();
      await expect(
        t.pool.query(
          `INSERT INTO users (venue_id, login, display_name, password_hash, role) VALUES ($1, 'op', 'Op', 'x', 'operator')`,
          [venueId],
        ),
      ).rejects.toThrow(/check constraint/);
    });

    it('rejects staff without a venue', async () => {
      await expect(
        t.pool.query(
          `INSERT INTO users (venue_id, login, display_name, password_hash, role) VALUES (NULL, 'adm', 'Adm', 'x', 'admin')`,
        ),
      ).rejects.toThrow(/check constraint/);
    });

    it('adds a suspended_at column to venues, empty for a new venue', async () => {
      const venueId = await t.createVenue();
      const result = await t.pool.query<{ suspended_at: Date | null }>('SELECT suspended_at FROM venues WHERE id = $1', [venueId]);
      expect(result.rows[0]?.suspended_at).toBeNull();
    });
  });

  describe('createOperator (CLI)', () => {
    it('creates an operator without a venue', async () => {
      const { operatorId } = await createOperator(t.pool, hasher, {
        login: 'operator.ira',
        displayName: 'Ірина',
        password: OPERATOR_PASSWORD,
      });
      const row = await t.pool.query<{ role: string; venue_id: string | null }>(
        'SELECT role, venue_id FROM users WHERE id = $1',
        [operatorId],
      );
      expect(row.rows[0]).toEqual({ role: 'operator', venue_id: null });
    });

    it('refuses a login that is already taken', async () => {
      const venueId = await t.createVenue();
      await t.createStaff({ venueId, login: 'admin.a', role: 'admin' });
      await expect(
        createOperator(t.pool, hasher, { login: 'ADMIN.A', displayName: 'Op', password: OPERATOR_PASSWORD }),
      ).rejects.toThrow(SetupError);
    });

    it('refuses a short password', async () => {
      await expect(createOperator(t.pool, hasher, { login: 'op.x', displayName: 'Op', password: 'short' })).rejects.toThrow(
        SetupError,
      );
    });
  });

  describe('login', () => {
    it('gives the operator a token without a venue, and refresh keeps it that way', async () => {
      await createOperator(t.pool, hasher, { login: 'operator.ira', displayName: 'Ірина', password: OPERATOR_PASSWORD });
      const pair = await t.login('operator.ira', OPERATOR_PASSWORD);
      expect(claimsOf(pair.access_token)).toMatchObject({ role: 'operator', venue_id: null });

      const refreshed = await t.http().post('/v1/auth/refresh').send({ refresh_token: pair.refresh_token }).expect(200);
      const body = refreshed.body as { access_token: string };
      expect(claimsOf(body.access_token)).toMatchObject({ role: 'operator', venue_id: null });
    });
  });

  describe('access', () => {
    it('keeps venue routes closed to the operator', async () => {
      const token = await operatorToken();
      await t.http().get('/v1/venue/me').set('Authorization', `Bearer ${token}`).expect(403);
      await t.http().get('/v1/venue/lots').set('Authorization', `Bearer ${token}`).expect(403);
    });

    it('keeps platform routes closed to admins, cashiers and B2C keys', async () => {
      const venueId = await t.createVenue();
      await t.createStaff({ venueId, login: 'admin.a', role: 'admin' });
      await t.createStaff({ venueId, login: 'cashier.a', role: 'cashier' });
      const admin = await t.login('admin.a', TEST_PASSWORD);
      const cashier = await t.login('cashier.a', TEST_PASSWORD);

      await t.http().get('/v1/platform/venues').set('Authorization', `Bearer ${admin.access_token}`).expect(403);
      await t.http().get('/v1/platform/venues').set('Authorization', `Bearer ${cashier.access_token}`).expect(403);
      await t.http().get('/v1/platform/venues').set('X-API-Key', 'b2c_whatever').expect(401);
      await t.http().get('/v1/platform/venues').expect(401);
    });
  });

  describe('GET /v1/platform/venues', () => {
    it('lists every venue with its status and number of active staff', async () => {
      const token = await operatorToken();
      const a = await t.createVenue({ name: 'Пекарня «Жито»' });
      const b = await t.createVenue({ name: 'Кав\'ярня «Зерно»' });
      await t.createStaff({ venueId: a, login: 'admin.a', role: 'admin' });
      await t.createStaff({ venueId: a, login: 'cashier.a', role: 'cashier' });
      await t.createStaff({ venueId: a, login: 'cashier.off', role: 'cashier', isActive: false });
      await t.pool.query('UPDATE venues SET suspended_at = now() WHERE id = $1', [b]);

      const response = await t.http().get('/v1/platform/venues').set('Authorization', `Bearer ${token}`).expect(200);
      const items = (response.body as { items: { id: string; status: string; active_staff_count: number }[] }).items;

      expect(items).toHaveLength(2);
      expect(items.find((v) => v.id === a)).toMatchObject({
        name: 'Пекарня «Жито»',
        address: 'вул. Хрещатик, 1, Київ',
        status: 'active',
        active_staff_count: 2,
      });
      expect(items.find((v) => v.id === b)).toMatchObject({ status: 'suspended', active_staff_count: 0 });
    });

    it('counts only active lots whose pickup window is still open, as a number only', async () => {
      const token = await operatorToken();
      const a = await t.createVenue({ name: 'Пекарня «Жито»' });
      const b = await t.createVenue({ name: 'Порожній заклад' });
      const lot = (status: string, toHours: number) =>
        t.pool.query(
          `INSERT INTO lots (venue_id, name, base_price_minor, quantity, pickup_from, pickup_to, status, published_at)
           VALUES ($1, 'Круасан', 2700, 3, now() - interval '5 hours', now() + make_interval(hours => $3), $2::lot_status,
                   CASE WHEN $2 = 'draft' THEN NULL ELSE now() END)`,
          [a, status, toHours],
        );
      await lot('active', 2);
      await lot('active', 3);
      await lot('active', -1);
      await lot('draft', 2);
      await lot('sold_out', 2);
      await lot('withdrawn', 2);

      const response = await t.http().get('/v1/platform/venues').set('Authorization', `Bearer ${token}`).expect(200);
      const items = (response.body as { items: { id: string; active_lot_count: number }[] }).items;
      expect(items.find((v) => v.id === a)?.active_lot_count).toBe(2);
      expect(items.find((v) => v.id === b)?.active_lot_count).toBe(0);
      expect(JSON.stringify(response.body)).not.toContain('Круасан');

      const detail = await t.http().get(`/v1/platform/venues/${a}`).set('Authorization', `Bearer ${token}`).expect(200);
      expect((detail.body as { active_lot_count: number }).active_lot_count).toBe(2);
    });

    it('is empty when there are no venues', async () => {
      const token = await operatorToken();
      const response = await t.http().get('/v1/platform/venues').set('Authorization', `Bearer ${token}`).expect(200);
      expect(response.body).toEqual({ items: [] });
    });
  });

  describe('POST /v1/platform/venues', () => {
    const newVenue = {
      name: 'Кав\'ярня «Зерно»',
      address: 'вул. Січових Стрільців, 5, Львів',
      latitude: 49.8397,
      longitude: 24.0297,
      timezone: 'Europe/Kyiv',
      admin: { login: 'admin.taras', display_name: 'Тарас Бойко', password: 'taras-secret-pass' },
    };

    it('creates the venue with its first admin, who can then log in', async () => {
      const token = await operatorToken();
      const response = await t.http().post('/v1/platform/venues').set('Authorization', `Bearer ${token}`).send(newVenue).expect(201);
      const body = response.body as Record<string, unknown> & { id: string; admins: Record<string, unknown>[] };

      expect(body).toMatchObject({
        name: newVenue.name,
        address: newVenue.address,
        latitude: 49.8397,
        longitude: 24.0297,
        timezone: 'Europe/Kyiv',
        status: 'active',
        active_staff_count: 1,
      });
      expect(body.admins).toEqual([
        expect.objectContaining({ login: 'admin.taras', display_name: 'Тарас Бойко', role: 'admin', is_active: true }),
      ]);
      expect(JSON.stringify(body)).not.toMatch(/password|hash/i);

      const admin = await t.login('admin.taras', 'taras-secret-pass');
      const me = await t.http().get('/v1/venue/me').set('Authorization', `Bearer ${admin.access_token}`).expect(200);
      expect((me.body as { venue: { name: string } }).venue.name).toBe(newVenue.name);
    });

    it('defaults the time zone to Kyiv', async () => {
      const token = await operatorToken();
      const withoutTimezone = { ...newVenue, timezone: undefined };
      const response = await t
        .http()
        .post('/v1/platform/venues')
        .set('Authorization', `Bearer ${token}`)
        .send(withoutTimezone)
        .expect(201);
      expect((response.body as { timezone: string }).timezone).toBe('Europe/Kyiv');
    });

    it('answers 409 for a taken login and creates nothing', async () => {
      const token = await operatorToken();
      const existing = await t.createVenue();
      await t.createStaff({ venueId: existing, login: 'admin.taras', role: 'admin' });

      const response = await t.http().post('/v1/platform/venues').set('Authorization', `Bearer ${token}`).send(newVenue).expect(409);
      expect((response.body as { code: string }).code).toBe('LOGIN_TAKEN');
      const count = await t.pool.query<{ n: number }>('SELECT count(*)::int AS n FROM venues');
      expect(count.rows[0]?.n).toBe(1);
    });

    it.each([
      ['latitude out of range', { latitude: 91 }],
      ['longitude out of range', { longitude: -181 }],
      ['unknown time zone', { timezone: 'Mars/Base' }],
      ['empty name', { name: ' ' }],
      ['short admin password', { admin: { ...newVenue.admin, password: 'short' } }],
      ['bad admin login', { admin: { ...newVenue.admin, login: 'з пробілом' } }],
      ['missing admin', { admin: undefined }],
      ['unknown field', { owner: 'x' }],
    ])('answers 400 for %s', async (_case, change) => {
      const token = await operatorToken();
      await t
        .http()
        .post('/v1/platform/venues')
        .set('Authorization', `Bearer ${token}`)
        .send({ ...newVenue, ...change })
        .expect(400);
    });

    it('is closed to admins', async () => {
      const venueId = await t.createVenue();
      await t.createStaff({ venueId, login: 'admin.a', role: 'admin' });
      const admin = await t.login('admin.a');
      await t.http().post('/v1/platform/venues').set('Authorization', `Bearer ${admin.access_token}`).send(newVenue).expect(403);
    });
  });

  describe('GET /v1/platform/venues/:venueId', () => {
    it('shows the venue with its admins only, without password hashes', async () => {
      const token = await operatorToken();
      const venueId = await t.createVenue();
      await t.createStaff({ venueId, login: 'admin.a', role: 'admin' });
      await t.createStaff({ venueId, login: 'cashier.a', role: 'cashier' });

      const response = await t.http().get(`/v1/platform/venues/${venueId}`).set('Authorization', `Bearer ${token}`).expect(200);
      const body = response.body as { id: string; admins: { login: string }[] };
      expect(body.id).toBe(venueId);
      expect(body.admins.map((a) => a.login)).toEqual(['admin.a']);
      expect(JSON.stringify(body)).not.toMatch(/password|hash/i);
    });

    it('answers 404 for an unknown venue and 400 for a malformed id', async () => {
      const token = await operatorToken();
      await t
        .http()
        .get('/v1/platform/venues/0193a0c2-0000-7000-8000-000000000000')
        .set('Authorization', `Bearer ${token}`)
        .expect(404);
      await t.http().get('/v1/platform/venues/not-a-uuid').set('Authorization', `Bearer ${token}`).expect(400);
    });
  });
});
