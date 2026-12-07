import { PasswordHasher } from '../src/auth/password-hasher';
import { createAdmin, seedDev, SetupError } from '../src/cli/staff-setup';
import { createTestApp, TestApp } from './support/test-app';

const VENUE = { name: 'Кав\'ярня «Зерно»', address: 'вул. Січових Стрільців, 5, Львів', latitude: 49.84, longitude: 24.03 };

describe('First admin setup (CLI)', () => {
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

  describe('createAdmin', () => {
    it('creates a venue and its first admin, who can log in and manage staff', async () => {
      const result = await createAdmin(t.pool, hasher, {
        venue: VENUE,
        login: 'admin.taras',
        displayName: 'Тарас Бойко',
        password: 'taras-secret-pass',
      });

      const venue = await t.pool.query<{ name: string; timezone: string }>(
        'SELECT name, timezone FROM venues WHERE id = $1',
        [result.venueId],
      );
      expect(venue.rows[0]).toEqual({ name: VENUE.name, timezone: 'Europe/Kyiv' });
      const tokens = await t.login('admin.taras', 'taras-secret-pass');
      await t.http().get('/v1/venue/staff').set('Authorization', `Bearer ${tokens.access_token}`).expect(200);
    });

    it('adds an admin to an existing venue', async () => {
      const venueId = await t.createVenue();

      const result = await createAdmin(t.pool, hasher, {
        venue: { id: venueId },
        login: 'admin.second',
        displayName: 'Друга адміністраторка',
        password: 'second-secret-pass',
      });

      expect(result.venueId).toBe(venueId);
    });

    it('rejects an unknown venue id', async () => {
      await expect(
        createAdmin(t.pool, hasher, {
          venue: { id: '0193a0c2-0000-7000-8000-000000000000' },
          login: 'admin.second',
          displayName: 'Друга',
          password: 'second-secret-pass',
        }),
      ).rejects.toThrow(SetupError);
    });

    it.each([
      ['a short password', { password: 'short' }],
      ['a login with spaces', { login: 'admin taras' }],
      ['an empty display name', { displayName: '' }],
      ['an empty venue name', { venue: { ...VENUE, name: '' } }],
      ['a latitude out of range', { venue: { ...VENUE, latitude: 91 } }],
    ])('rejects %s and creates nothing', async (_case, override) => {
      await expect(
        createAdmin(t.pool, hasher, {
          venue: VENUE,
          login: 'admin.taras',
          displayName: 'Тарас Бойко',
          password: 'taras-secret-pass',
          ...override,
        }),
      ).rejects.toThrow(SetupError);

      const count = await t.pool.query<{ n: string }>('SELECT count(*) AS n FROM venues');
      expect(count.rows[0]?.n).toBe('0');
    });

    it('rejects a login that is already taken and leaves no orphan venue', async () => {
      const venueId = await t.createVenue();
      await t.createStaff({ venueId, login: 'admin.taras', role: 'admin' });

      await expect(
        createAdmin(t.pool, hasher, {
          venue: VENUE,
          login: 'Admin.Taras',
          displayName: 'Тарас Бойко',
          password: 'taras-secret-pass',
        }),
      ).rejects.toThrow(SetupError);

      const count = await t.pool.query<{ n: string }>('SELECT count(*) AS n FROM venues');
      expect(count.rows[0]?.n).toBe('1');
    });
  });

  describe('seedDev', () => {
    it('creates the demo venue with admin.maria and cashier.olena matching the mobile mock data', async () => {
      await seedDev(t.pool, hasher, 'correct-horse-battery');

      const admin = await t.login('admin.maria', 'correct-horse-battery');
      const me = await t.http().get('/v1/venue/me').set('Authorization', `Bearer ${admin.access_token}`).expect(200);
      expect(me.body).toMatchObject({
        staff: { login: 'admin.maria', display_name: 'Марія Гнатюк', role: 'admin' },
        venue: { name: 'Пекарня «Жито»' },
      });
      const cashier = await t.login('cashier.olena', 'correct-horse-battery');
      const cashierMe = await t.http()
        .get('/v1/venue/me')
        .set('Authorization', `Bearer ${cashier.access_token}`)
        .expect(200);
      expect(cashierMe.body).toMatchObject({ staff: { display_name: 'Олена Коваль', role: 'cashier' } });
    });

    it('can run twice without duplicating data', async () => {
      await seedDev(t.pool, hasher, 'correct-horse-battery');
      await seedDev(t.pool, hasher, 'correct-horse-battery');

      const venues = await t.pool.query<{ n: string }>('SELECT count(*) AS n FROM venues');
      const users = await t.pool.query<{ n: string }>('SELECT count(*) AS n FROM users');
      expect([venues.rows[0]?.n, users.rows[0]?.n]).toEqual(['1', '2']);
    });

    it('refuses a password shorter than the login rules allow', async () => {
      await expect(seedDev(t.pool, hasher, 'short')).rejects.toThrow(SetupError);
    });
  });
});
