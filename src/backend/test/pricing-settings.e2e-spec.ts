import { createTestApp, TestApp } from './support/test-app';

interface SettingsBody {
  lot_discount_percent: number;
  min_markup_percent: number;
}

interface ErrorBody {
  code: string;
}

describe('Lot pricing settings («Ціни лотів», PRD 4.12)', () => {
  let t: TestApp;
  let venueId: string;
  let cashierToken: string;
  let adminToken: string;

  beforeAll(async () => {
    t = await createTestApp();
  });

  afterAll(async () => {
    await t.close();
  });

  beforeEach(async () => {
    await t.reset();
    venueId = await t.createVenue();
    await t.createStaff({ venueId, login: 'cashier.olena', role: 'cashier' });
    await t.createStaff({ venueId, login: 'admin.maria', role: 'admin' });
    cashierToken = (await t.login('cashier.olena')).access_token;
    adminToken = (await t.login('admin.maria')).access_token;
  });

  const bearer = (token: string): [string, string] => ['Authorization', `Bearer ${token}`];
  const get = (token = adminToken) => t.http().get('/v1/venue/pricing-settings').set(...bearer(token));
  const patch = (body: unknown, token = adminToken) =>
    t.http().patch('/v1/venue/pricing-settings').set(...bearer(token)).send(body as object);

  it('returns the defaults 50 / 0 to the admin, with exactly the two fields, without any POS connection', async () => {
    const response = await get().expect(200);

    expect(response.body).toEqual({ lot_discount_percent: 50, min_markup_percent: 0 });
    const connections = await t.pool.query('SELECT 1 FROM pos_connections WHERE venue_id = $1', [venueId]);
    expect(connections.rowCount).toBe(0);
  });

  it('requires a token and refuses a cashier with 403 FORBIDDEN on both routes', async () => {
    await t.http().get('/v1/venue/pricing-settings').expect(401);
    await t.http().patch('/v1/venue/pricing-settings').send({ lot_discount_percent: 40 }).expect(401);

    const read = await get(cashierToken).expect(403);
    expect((read.body as ErrorBody).code).toBe('FORBIDDEN');
    const write = await patch({ lot_discount_percent: 40 }, cashierToken).expect(403);
    expect((write.body as ErrorBody).code).toBe('FORBIDDEN');
    expect((await get().expect(200)).body).toEqual({ lot_discount_percent: 50, min_markup_percent: 0 });
  });

  it('saves both values and returns the new state', async () => {
    const response = await patch({ lot_discount_percent: 35, min_markup_percent: 20 }).expect(200);

    expect(response.body).toEqual({ lot_discount_percent: 35, min_markup_percent: 20 });
    expect((await get().expect(200)).body).toEqual({ lot_discount_percent: 35, min_markup_percent: 20 });
    const stored = await t.pool.query<SettingsBody>('SELECT lot_discount_percent, min_markup_percent FROM venues WHERE id = $1', [venueId]);
    expect(stored.rows[0]).toEqual({ lot_discount_percent: 35, min_markup_percent: 20 });
  });

  it('changes only the sent field', async () => {
    await patch({ lot_discount_percent: 35, min_markup_percent: 20 }).expect(200);

    expect((await patch({ min_markup_percent: 0 }).expect(200)).body).toEqual({ lot_discount_percent: 35, min_markup_percent: 0 });
    expect((await patch({ lot_discount_percent: 90 }).expect(200)).body).toEqual({ lot_discount_percent: 90, min_markup_percent: 0 });
  });

  it('accepts the boundaries: discount 10 and 90, markup 0 and 100', async () => {
    expect((await patch({ lot_discount_percent: 10, min_markup_percent: 100 }).expect(200)).body).toEqual({
      lot_discount_percent: 10,
      min_markup_percent: 100,
    });
    expect((await patch({ lot_discount_percent: 90, min_markup_percent: 0 }).expect(200)).body).toEqual({
      lot_discount_percent: 90,
      min_markup_percent: 0,
    });
  });

  it('rejects out-of-range, fractional, non-numeric and empty bodies with 400 VALIDATION_ERROR and saves nothing', async () => {
    const invalid = [
      { lot_discount_percent: 9 },
      { lot_discount_percent: 91 },
      { lot_discount_percent: 0 },
      { min_markup_percent: -1 },
      { min_markup_percent: 101 },
      { lot_discount_percent: 50.5 },
      { min_markup_percent: 10.5 },
      { lot_discount_percent: '50' },
      { min_markup_percent: null },
      { lot_discount_percent: 40, min_markup_percent: 101 },
      {},
    ];
    for (const body of invalid) {
      const response = await patch(body).expect(400);
      expect((response.body as ErrorBody).code).toBe('VALIDATION_ERROR');
    }
    expect((await get().expect(200)).body).toEqual({ lot_discount_percent: 50, min_markup_percent: 0 });
  });

  it('keeps each venue to its own settings', async () => {
    const otherVenue = await t.createVenue({ name: 'Кав\'ярня «Зерно»' });
    await t.createStaff({ venueId: otherVenue, login: 'admin.other', role: 'admin' });
    const otherToken = (await t.login('admin.other')).access_token;

    await patch({ lot_discount_percent: 20, min_markup_percent: 15 }).expect(200);

    expect((await get(otherToken).expect(200)).body).toEqual({ lot_discount_percent: 50, min_markup_percent: 0 });
    await patch({ lot_discount_percent: 70 }, otherToken).expect(200);
    expect((await get().expect(200)).body).toEqual({ lot_discount_percent: 20, min_markup_percent: 15 });
  });
});
