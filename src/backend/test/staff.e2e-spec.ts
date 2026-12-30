import { createTestApp, TEST_PASSWORD, TestApp } from './support/test-app';

interface StaffBody {
  id: string;
  login: string;
  display_name: string;
  role: string;
  is_active: boolean;
  created_at: string;
}

interface ErrorBody {
  code: string;
  details?: Record<string, unknown>;
}

const NEW_CASHIER = { login: 'cashier.ivan', display_name: 'Іван Петренко', password: 'ivan-secret-pass-1' };

describe('Venue staff accounts', () => {
  let t: TestApp;
  let venueId: string;
  let adminToken: string;
  let cashierToken: string;
  let cashierId: string;
  let adminId: string;

  beforeAll(async () => {
    t = await createTestApp();
  });

  afterAll(async () => {
    await t.close();
  });

  beforeEach(async () => {
    await t.reset();
    venueId = await t.createVenue();
    adminId = await t.createStaff({ venueId, login: 'admin.maria', role: 'admin', displayName: 'Марія Гуцуляк' });
    cashierId = await t.createStaff({ venueId, login: 'cashier.olena', role: 'cashier', displayName: 'Олена Коваль' });
    adminToken = (await t.login('admin.maria')).access_token;
    cashierToken = (await t.login('cashier.olena')).access_token;
  });

  const asAdmin = (token: string): [string, string] => ['Authorization', `Bearer ${token}`];

  describe('GET /v1/venue/staff', () => {
    it('lists the accounts of the admin venue only, with contract fields', async () => {
      const otherVenue = await t.createVenue({ name: 'Кав\'ярня «Зерно»' });
      await t.createStaff({ venueId: otherVenue, login: 'cashier.other', role: 'cashier' });

      const response = await t.http().get('/v1/venue/staff').set(...asAdmin(adminToken)).expect(200);

      const items = (response.body as { items: StaffBody[] }).items;
      expect(items.map((s) => s.login).sort()).toEqual(['admin.maria', 'cashier.olena']);
      const olena = items.find((s) => s.login === 'cashier.olena');
      expect(olena && Object.keys(olena).sort()).toEqual(
        ['created_at', 'display_name', 'id', 'is_active', 'login', 'role'],
      );
      expect(olena).toMatchObject({ id: cashierId, display_name: 'Олена Коваль', role: 'cashier', is_active: true });
    });

    it('filters by is_active', async () => {
      await t.createStaff({ venueId, login: 'cashier.former', role: 'cashier', isActive: false });

      const inactive = await t.http().get('/v1/venue/staff?is_active=false').set(...asAdmin(adminToken)).expect(200);
      const active = await t.http().get('/v1/venue/staff?is_active=true').set(...asAdmin(adminToken)).expect(200);

      expect((inactive.body as { items: StaffBody[] }).items.map((s) => s.login)).toEqual(['cashier.former']);
      expect((active.body as { items: StaffBody[] }).items).toHaveLength(2);
    });

    it('rejects a non-boolean is_active with 400', async () => {
      const response = await t.http().get('/v1/venue/staff?is_active=maybe').set(...asAdmin(adminToken)).expect(400);

      expect((response.body as ErrorBody).code).toBe('VALIDATION_ERROR');
    });

    it('forbids the cashier role with 403 FORBIDDEN', async () => {
      const response = await t.http().get('/v1/venue/staff').set(...asAdmin(cashierToken)).expect(403);

      expect(response.body).toEqual({
        code: 'FORBIDDEN',
        message: 'Role is not allowed to perform this operation.',
      });
    });
  });

  describe('POST /v1/venue/staff', () => {
    it('creates a cashier in the admin venue who can then log in', async () => {
      const response = await t.http().post('/v1/venue/staff').set(...asAdmin(adminToken)).send(NEW_CASHIER).expect(201);

      const created = response.body as StaffBody;
      expect(created).toMatchObject({
        login: 'cashier.ivan',
        display_name: 'Іван Петренко',
        role: 'cashier',
        is_active: true,
      });
      expect(new Date(created.created_at).toISOString()).toBe(created.created_at);
      expect(Object.keys(created)).not.toContain('password_hash');

      const tokens = await t.login('cashier.ivan', NEW_CASHIER.password);
      const me = await t.http().get('/v1/venue/me').set(...asAdmin(tokens.access_token)).expect(200);
      expect((me.body as { staff: { role: string } }).staff.role).toBe('cashier');
    });

    it('stores the password as Argon2id with m=19 MiB, t=2, p=1', async () => {
      await t.http().post('/v1/venue/staff').set(...asAdmin(adminToken)).send(NEW_CASHIER).expect(201);

      const row = await t.pool.query<{ password_hash: string }>(
        "SELECT password_hash FROM users WHERE login = 'cashier.ivan'",
      );
      expect(row.rows[0]?.password_hash).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
    });

    it('answers 409 LOGIN_TAKEN for a login already in use, ignoring case and venue', async () => {
      const otherVenue = await t.createVenue();
      await t.createStaff({ venueId: otherVenue, login: 'cashier.ivan', role: 'cashier' });

      const response = await t.http()
        .post('/v1/venue/staff')
        .set(...asAdmin(adminToken))
        .send({ ...NEW_CASHIER, login: 'Cashier.Ivan' })
        .expect(409);

      expect(response.body).toEqual({ code: 'LOGIN_TAKEN', message: 'Login is already in use.' });
    });

    it.each([
      ['a short password', { ...NEW_CASHIER, password: 'short' }],
      ['an empty display name', { ...NEW_CASHIER, display_name: '' }],
      ['a missing display name', { login: NEW_CASHIER.login, password: NEW_CASHIER.password }],
      ['a role field', { ...NEW_CASHIER, role: 'admin' }],
    ])('rejects %s with 400', async (_case, payload) => {
      const response = await t.http().post('/v1/venue/staff').set(...asAdmin(adminToken)).send(payload).expect(400);

      expect((response.body as ErrorBody).code).toBe('VALIDATION_ERROR');
    });

    it('forbids the cashier role', async () => {
      await t.http().post('/v1/venue/staff').set(...asAdmin(cashierToken)).send(NEW_CASHIER).expect(403);
    });
  });

  describe('PATCH /v1/venue/staff/{staffId}', () => {
    it('renames an account', async () => {
      const response = await t.http()
        .patch(`/v1/venue/staff/${cashierId}`)
        .set(...asAdmin(adminToken))
        .send({ display_name: 'Олена Коваль-Шевчук' })
        .expect(200);

      expect(response.body).toMatchObject({ id: cashierId, display_name: 'Олена Коваль-Шевчук', is_active: true });
    });

    it('deactivates an account: refresh tokens are revoked and login gives 401', async () => {
      const session = await t.login('cashier.olena');

      const response = await t.http()
        .patch(`/v1/venue/staff/${cashierId}`)
        .set(...asAdmin(adminToken))
        .send({ is_active: false })
        .expect(200);

      expect((response.body as StaffBody).is_active).toBe(false);
      await t.http().post('/v1/auth/refresh').send({ refresh_token: session.refresh_token }).expect(401);
      const login = await t.http()
        .post('/v1/auth/login')
        .send({ login: 'cashier.olena', password: TEST_PASSWORD })
        .expect(401);
      expect((login.body as ErrorBody).code).toBe('INVALID_CREDENTIALS');
    });

    it('stops a deactivated account at once: its unexpired access token gets 401', async () => {
      await t.http().get('/v1/venue/lots').set(...asAdmin(cashierToken)).expect(200);

      await t.http().patch(`/v1/venue/staff/${cashierId}`).set(...asAdmin(adminToken)).send({ is_active: false }).expect(200);

      await t.http().get('/v1/venue/lots').set(...asAdmin(cashierToken)).expect(401);
    });

    it('stops an anonymized account at once: its unexpired access token gets 401', async () => {
      await t.http().post(`/v1/venue/staff/${cashierId}/anonymize`).set(...asAdmin(adminToken)).expect(204);

      await t.http().get('/v1/venue/lots').set(...asAdmin(cashierToken)).expect(401);
    });

    it('reactivates an account', async () => {
      await t.pool.query('UPDATE users SET is_active = false WHERE id = $1', [cashierId]);

      await t.http().patch(`/v1/venue/staff/${cashierId}`).set(...asAdmin(adminToken)).send({ is_active: true }).expect(200);

      await t.login('cashier.olena');
    });

    it('answers 404 NOT_FOUND for an account of another venue', async () => {
      const otherVenue = await t.createVenue();
      const stranger = await t.createStaff({ venueId: otherVenue, login: 'cashier.other', role: 'cashier' });

      const response = await t.http()
        .patch(`/v1/venue/staff/${stranger}`)
        .set(...asAdmin(adminToken))
        .send({ is_active: false })
        .expect(404);

      expect(response.body).toEqual({ code: 'NOT_FOUND', message: 'Resource not found.' });
      await t.login('cashier.other');
    });

    it.each([
      ['an empty body', {}],
      ['an unknown field', { login: 'renamed' }],
      ['a non-boolean is_active', { is_active: 'no' }],
      ['a too long display name', { display_name: 'x'.repeat(101) }],
    ])('rejects %s with 400', async (_case, payload) => {
      const response = await t.http()
        .patch(`/v1/venue/staff/${cashierId}`)
        .set(...asAdmin(adminToken))
        .send(payload)
        .expect(400);

      expect((response.body as ErrorBody).code).toBe('VALIDATION_ERROR');
    });

    it('rejects a staffId that is not a UUID with 400', async () => {
      const response = await t.http()
        .patch('/v1/venue/staff/not-a-uuid')
        .set(...asAdmin(adminToken))
        .send({ is_active: false })
        .expect(400);

      expect((response.body as ErrorBody).code).toBe('VALIDATION_ERROR');
    });

    it('forbids the cashier role', async () => {
      await t.http().patch(`/v1/venue/staff/${cashierId}`).set(...asAdmin(cashierToken)).send({ is_active: false }).expect(403);
    });
  });

  describe('admins are managed by the platform operator only', () => {
    it('refuses to deactivate another admin with 403 FORBIDDEN and leaves the account working', async () => {
      const otherAdminId = await t.createStaff({ venueId, login: 'admin.taras', role: 'admin' });
      const otherAdminToken = (await t.login('admin.taras')).access_token;

      const response = await t.http().patch(`/v1/venue/staff/${otherAdminId}`).set(...asAdmin(adminToken)).send({ is_active: false }).expect(403);

      expect((response.body as ErrorBody).code).toBe('FORBIDDEN');
      await t.http().get('/v1/venue/staff').set(...asAdmin(otherAdminToken)).expect(200);
    });

    it('refuses to deactivate oneself with 403 FORBIDDEN', async () => {
      await t.http().patch(`/v1/venue/staff/${adminId}`).set(...asAdmin(adminToken)).send({ is_active: false }).expect(403);

      await t.http().get('/v1/venue/staff').set(...asAdmin(adminToken)).expect(200);
    });

    it('refuses to reactivate an admin the operator switched off', async () => {
      const otherAdminId = await t.createStaff({ venueId, login: 'admin.taras', role: 'admin', isActive: false });

      await t.http().patch(`/v1/venue/staff/${otherAdminId}`).set(...asAdmin(adminToken)).send({ is_active: true }).expect(403);
    });

    it('refuses to anonymize an admin, oneself included, with 403 FORBIDDEN', async () => {
      const otherAdminId = await t.createStaff({ venueId, login: 'admin.taras', role: 'admin' });

      await t.http().post(`/v1/venue/staff/${otherAdminId}/anonymize`).set(...asAdmin(adminToken)).expect(403);
      await t.http().post(`/v1/venue/staff/${adminId}/anonymize`).set(...asAdmin(adminToken)).expect(403);
      await t.login('admin.taras');
    });

    it('still lets an admin rename another admin', async () => {
      const otherAdminId = await t.createStaff({ venueId, login: 'admin.taras', role: 'admin' });

      await t.http().patch(`/v1/venue/staff/${otherAdminId}`).set(...asAdmin(adminToken)).send({ display_name: 'Тарас Бойко' }).expect(200);
    });
  });

  describe('POST /v1/venue/staff/{staffId}/anonymize', () => {
    it('replaces login, password and name, deactivates the account and revokes its sessions', async () => {
      const session = await t.login('cashier.olena');

      await t.http().post(`/v1/venue/staff/${cashierId}/anonymize`).set(...asAdmin(adminToken)).expect(204);

      const row = await t.pool.query<{
        login: string;
        display_name: string;
        is_active: boolean;
        anonymized_at: Date | null;
      }>('SELECT login, display_name, is_active, anonymized_at FROM users WHERE id = $1', [cashierId]);
      const user = row.rows[0];
      expect(user?.login).not.toBe('cashier.olena');
      expect(user?.display_name).not.toBe('Олена Коваль');
      expect(user?.is_active).toBe(false);
      expect(user?.anonymized_at).toBeInstanceOf(Date);

      await t.http().post('/v1/auth/refresh').send({ refresh_token: session.refresh_token }).expect(401);
      await t.http().post('/v1/auth/login').send({ login: 'cashier.olena', password: TEST_PASSWORD }).expect(401);
    });

    it('frees the old login for a new account', async () => {
      await t.http().post(`/v1/venue/staff/${cashierId}/anonymize`).set(...asAdmin(adminToken)).expect(204);

      await t.http()
        .post('/v1/venue/staff')
        .set(...asAdmin(adminToken))
        .send({ ...NEW_CASHIER, login: 'cashier.olena' })
        .expect(201);
    });

    it('answers 404 for an account of another venue', async () => {
      const otherVenue = await t.createVenue();
      const stranger = await t.createStaff({ venueId: otherVenue, login: 'cashier.other', role: 'cashier' });

      await t.http().post(`/v1/venue/staff/${stranger}/anonymize`).set(...asAdmin(adminToken)).expect(404);
    });

    it('forbids the cashier role', async () => {
      await t.http().post(`/v1/venue/staff/${cashierId}/anonymize`).set(...asAdmin(cashierToken)).expect(403);
    });
  });
});
