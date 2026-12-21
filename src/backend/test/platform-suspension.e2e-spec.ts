import { PasswordHasher } from '../src/auth/password-hasher';
import { createOperator } from '../src/platform/platform-setup';
import { createTestApp, TestApp, TokenPairBody } from './support/test-app';

const OPERATOR_PASSWORD = 'operator-secret-pass';

describe('Suspended venue: staff access', () => {
  let t: TestApp;
  let venueId: string;
  let otherVenueId: string;
  let admin: TokenPairBody;
  let cashier: TokenPairBody;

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
    await t.createStaff({ venueId, login: 'admin.a', role: 'admin' });
    await t.createStaff({ venueId, login: 'cashier.a', role: 'cashier' });
    await t.createStaff({ venueId: otherVenueId, login: 'admin.b', role: 'admin' });
    admin = await t.login('admin.a');
    cashier = await t.login('cashier.a');
  });

  async function suspend(id: string): Promise<void> {
    await t.pool.query('UPDATE venues SET suspended_at = now() WHERE id = $1', [id]);
  }

  it('refuses access tokens issued before the suspension, for admins and cashiers alike', async () => {
    await suspend(venueId);

    await t.http().get('/v1/venue/me').set('Authorization', `Bearer ${admin.access_token}`).expect(401);
    await t.http().get('/v1/venue/staff').set('Authorization', `Bearer ${admin.access_token}`).expect(401);
    await t.http().get('/v1/venue/me').set('Authorization', `Bearer ${cashier.access_token}`).expect(401);
    // The cashier cannot hand out orders while the venue is suspended.
    await t
      .http()
      .post('/v1/venue/redemptions')
      .set('Authorization', `Bearer ${cashier.access_token}`)
      .send({ token: 'whatever' })
      .expect(401);
  });

  it('refuses refresh and login of the staff of a suspended venue, like an inactive account', async () => {
    await suspend(venueId);

    await t.http().post('/v1/auth/refresh').send({ refresh_token: admin.refresh_token }).expect(401);
    const login = await t.http().post('/v1/auth/login').send({ login: 'admin.a', password: 'correct-horse-battery' });
    expect(login.status).toBe(401);
    expect((login.body as { code: string }).code).toBe('INVALID_CREDENTIALS');
  });

  it('leaves other venues and the operator untouched', async () => {
    await createOperator(t.pool, t.app.get(PasswordHasher), {
      login: 'operator.ira',
      displayName: 'Ірина',
      password: OPERATOR_PASSWORD,
    });
    await suspend(venueId);

    const other = await t.login('admin.b');
    await t.http().get('/v1/venue/me').set('Authorization', `Bearer ${other.access_token}`).expect(200);
    const operator = await t.login('operator.ira', OPERATOR_PASSWORD);
    await t.http().get('/v1/platform/venues').set('Authorization', `Bearer ${operator.access_token}`).expect(200);
  });

  it('lets the staff back in once the suspension is lifted', async () => {
    await suspend(venueId);
    await t.pool.query('UPDATE venues SET suspended_at = NULL WHERE id = $1', [venueId]);

    await t.http().get('/v1/venue/me').set('Authorization', `Bearer ${admin.access_token}`).expect(200);
    await t.login('admin.a');
  });
});
