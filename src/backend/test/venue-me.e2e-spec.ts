import { createTestApp, TestApp } from './support/test-app';

function todayIn(timezone: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: timezone }).format(new Date());
}

describe('Venue profile of the signed-in employee', () => {
  let t: TestApp;
  let cashierId: string;
  let cashierToken: string;

  beforeAll(async () => {
    t = await createTestApp();
  });

  afterAll(async () => {
    await t.close();
  });

  beforeEach(async () => {
    await t.reset();
    const venueId = await t.createVenue({ name: 'Пекарня «Жито»', timezone: 'Pacific/Kiritimati' });
    cashierId = await t.createStaff({ venueId, login: 'cashier.olena', role: 'cashier', displayName: 'Олена Коваль' });
    await t.createStaff({ venueId, login: 'admin.maria', role: 'admin', displayName: 'Марія' });
    cashierToken = (await t.login('cashier.olena')).access_token;
  });

  describe('GET /v1/venue/me', () => {
    it('returns the employee and the venue', async () => {
      const response = await t.http().get('/v1/venue/me').set('Authorization', `Bearer ${cashierToken}`).expect(200);

      expect(response.body).toEqual({
        staff: { id: cashierId, login: 'cashier.olena', display_name: 'Олена Коваль', role: 'cashier' },
        venue: { name: 'Пекарня «Жито»', photo_url: null },
      });
    });

    it('is available to the admin role too', async () => {
      const adminToken = (await t.login('admin.maria')).access_token;

      const response = await t.http().get('/v1/venue/me').set('Authorization', `Bearer ${adminToken}`).expect(200);

      expect((response.body as { staff: { role: string } }).staff.role).toBe('admin');
    });
  });

  describe('GET /v1/venue/me/today', () => {
    it('returns today in the venue time zone with zero counters while lots and orders do not exist yet', async () => {
      const response = await t.http().get('/v1/venue/me/today').set('Authorization', `Bearer ${cashierToken}`).expect(200);

      expect(response.body).toEqual({
        date: todayIn('Pacific/Kiritimati'),
        published_lots: 0,
        redeemed_orders: 0,
      });
    });

    it('requires a token', async () => {
      await t.http().get('/v1/venue/me/today').expect(401);
    });
  });
});
