import { createTestApp, TestApp } from './support/test-app';

function inHours(hours: number): string {
  return new Date(Date.now() + hours * 60 * 60 * 1000).toISOString();
}

function todayIn(timezone: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: timezone }).format(new Date());
}

describe('Venue profile of the signed-in employee', () => {
  let t: TestApp;
  let cashierId: string;
  let venueId: string;
  let cashierToken: string;

  beforeAll(async () => {
    t = await createTestApp();
  });

  afterAll(async () => {
    await t.close();
  });

  beforeEach(async () => {
    await t.reset();
    venueId = await t.createVenue({ name: 'Пекарня «Жито»', timezone: 'Pacific/Kiritimati' });
    cashierId = await t.createStaff({ venueId, login: 'cashier.olena', role: 'cashier', displayName: 'Олена Коваль' });
    await t.createStaff({ venueId, login: 'admin.maria', role: 'admin', displayName: 'Марія' });
    cashierToken = (await t.login('cashier.olena')).access_token;
  });

  describe('GET /v1/venue/me', () => {
    it('returns the employee and the venue', async () => {
      const response = await t.http().get('/v1/venue/me').set('Authorization', `Bearer ${cashierToken}`).expect(200);

      expect(response.body).toEqual({
        staff: { id: cashierId, login: 'cashier.olena', display_name: 'Олена Коваль', role: 'cashier' },
        venue: { id: venueId, name: 'Пекарня «Жито»', photo_url: null, timezone: 'Pacific/Kiritimati' },
      });
    });

    it('is available to the admin role too', async () => {
      const adminToken = (await t.login('admin.maria')).access_token;

      const response = await t.http().get('/v1/venue/me').set('Authorization', `Bearer ${adminToken}`).expect(200);

      expect((response.body as { staff: { role: string } }).staff.role).toBe('admin');
    });
  });

  describe('GET /v1/venue/me/today', () => {
    it('returns today in the venue time zone with zero counters for a new employee', async () => {
      const response = await t.http().get('/v1/venue/me/today').set('Authorization', `Bearer ${cashierToken}`).expect(200);

      expect(response.body).toEqual({
        date: todayIn('Pacific/Kiritimati'),
        published_lots: 0,
        redeemed_orders: 0,
      });
    });

    it('counts only the lots this employee published today', async () => {
      const adminToken = (await t.login('admin.maria')).access_token;
      const publishAs = async (token: string, name: string): Promise<string> => {
        const created = await t
          .http()
          .post('/v1/venue/lots')
          .set('Authorization', `Bearer ${token}`)
          .send({ name, base_price_minor: 4500, quantity: 2, pickup_from: inHours(1), pickup_to: inHours(3) })
          .expect(201);
        const id = (created.body as { id: string }).id;
        await t.http().post(`/v1/venue/lots/${id}/publish`).set('Authorization', `Bearer ${token}`).expect(200);
        return id;
      };
      const mine = await publishAs(cashierToken, 'Круасан');
      await publishAs(cashierToken, 'Багет');
      await publishAs(adminToken, 'Тістечко');
      await t
        .http()
        .post('/v1/venue/lots')
        .set('Authorization', `Bearer ${cashierToken}`)
        .send({ name: 'Чернетка', base_price_minor: 100, quantity: 1, pickup_from: inHours(1), pickup_to: inHours(2) })
        .expect(201);
      // Withdrawing later does not undo the publication.
      await t.http().post(`/v1/venue/lots/${mine}/withdraw`).set('Authorization', `Bearer ${cashierToken}`).expect(200);
      // A publication from yesterday (venue time) is not counted.
      const yesterday = await publishAs(cashierToken, 'Вчорашній');
      await t.pool.query(
        `UPDATE lot_status_history SET changed_at = now() - interval '1 day' WHERE lot_id = $1 AND to_status = 'active'`,
        [yesterday],
      );

      const response = await t.http().get('/v1/venue/me/today').set('Authorization', `Bearer ${cashierToken}`).expect(200);

      expect(response.body).toEqual({ date: todayIn('Pacific/Kiritimati'), published_lots: 2, redeemed_orders: 0 });
    });

    it('requires a token', async () => {
      await t.http().get('/v1/venue/me/today').expect(401);
    });
  });
});
