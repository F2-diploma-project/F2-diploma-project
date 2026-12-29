import { PasswordHasher } from '../src/auth/password-hasher';
import { createOperator } from '../src/platform/platform-setup';
import { createTestApp, TEST_PASSWORD, TestApp } from './support/test-app';

const OPERATOR_PASSWORD = 'operator-secret-pass';
const NEW_PASSWORD = 'brand-new-secret-pass';

describe('Platform operator: venue admins', () => {
  let t: TestApp;
  let venueId: string;
  let otherVenueId: string;
  let adminId: string;
  let operator: string;

  beforeAll(async () => {
    t = await createTestApp();
  });

  afterAll(async () => {
    await t.close();
  });

  beforeEach(async () => {
    await t.reset();
    venueId = await t.createVenue();
    otherVenueId = await t.createVenue({ name: 'Інший заклад' });
    adminId = await t.createStaff({ venueId, login: 'admin.a', role: 'admin' });
    await createOperator(t.pool, t.app.get(PasswordHasher), {
      login: 'operator.ira',
      displayName: 'Ірина',
      password: OPERATOR_PASSWORD,
    });
    operator = (await t.login('operator.ira', OPERATOR_PASSWORD)).access_token;
  });

  const asOperator = (): [string, string] => ['Authorization', `Bearer ${operator}`];

  function resetPassword(venue: string, userId: string, password = NEW_PASSWORD) {
    return t
      .http()
      .post(`/v1/platform/venues/${venue}/admins/${userId}/password`)
      .set(...asOperator())
      .send({ password });
  }

  it('stops a deactivated operator at once: the unexpired access token gets 401', async () => {
    await t.http().get('/v1/platform/venues').set(...asOperator()).expect(200);

    await t.pool.query(`UPDATE users SET is_active = false WHERE login = 'operator.ira'`);

    await t.http().get('/v1/platform/venues').set(...asOperator()).expect(401);
  });

  describe('POST /v1/platform/venues/:venueId/admins', () => {
    const newAdmin = { login: 'admin.second', display_name: 'Друга адміністраторка', password: 'second-secret-pass' };

    it('adds another admin who can log in', async () => {
      const response = await t.http().post(`/v1/platform/venues/${venueId}/admins`).set(...asOperator()).send(newAdmin).expect(201);
      expect(response.body).toMatchObject({ login: 'admin.second', role: 'admin', is_active: true });
      expect(JSON.stringify(response.body)).not.toMatch(/password|hash/i);
      await t.login('admin.second', 'second-secret-pass');
    });

    it('answers 409 for a taken login, 404 for an unknown venue, 400 for bad input', async () => {
      await t
        .http()
        .post(`/v1/platform/venues/${venueId}/admins`)
        .set(...asOperator())
        .send({ ...newAdmin, login: 'admin.a' })
        .expect(409);
      await t
        .http()
        .post('/v1/platform/venues/0193a0c2-0000-7000-8000-000000000000/admins')
        .set(...asOperator())
        .send(newAdmin)
        .expect(404);
      await t
        .http()
        .post(`/v1/platform/venues/${venueId}/admins`)
        .set(...asOperator())
        .send({ ...newAdmin, password: 'short' })
        .expect(400);
    });

    it('is closed to the venue admin', async () => {
      const admin = await t.login('admin.a');
      await t
        .http()
        .post(`/v1/platform/venues/${venueId}/admins`)
        .set('Authorization', `Bearer ${admin.access_token}`)
        .send(newAdmin)
        .expect(403);
    });
  });

  describe('POST /v1/platform/venues/:venueId/admins/:userId/password', () => {
    it('sets a new password, lifts the lock and ends every session of the admin', async () => {
      const before = await t.login('admin.a');
      await t.pool.query("UPDATE users SET failed_attempts = 3, locked_until = now() + interval '10 minutes' WHERE id = $1", [
        adminId,
      ]);

      await resetPassword(venueId, adminId).expect(204);

      await t.http().post('/v1/auth/login').send({ login: 'admin.a', password: TEST_PASSWORD }).expect(401);
      await t.login('admin.a', NEW_PASSWORD);
      await t.http().post('/v1/auth/refresh').send({ refresh_token: before.refresh_token }).expect(401);
    });

    it('answers 404 for a cashier, an admin of another venue and an inactive admin', async () => {
      const cashierId = await t.createStaff({ venueId, login: 'cashier.a', role: 'cashier' });
      const otherAdminId = await t.createStaff({ venueId: otherVenueId, login: 'admin.b', role: 'admin' });
      const inactiveId = await t.createStaff({ venueId, login: 'admin.off', role: 'admin', isActive: false });

      await resetPassword(venueId, cashierId).expect(404);
      await resetPassword(venueId, otherAdminId).expect(404);
      await resetPassword(venueId, inactiveId).expect(404);
      await t.login('admin.b');
    });

    it('answers 400 for a short password or a malformed id', async () => {
      await resetPassword(venueId, adminId, 'short').expect(400);
      await resetPassword(venueId, 'not-a-uuid').expect(400);
    });
  });
});
