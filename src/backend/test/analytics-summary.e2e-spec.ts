import { insertLot, insertOrder, HOUR, SECOND, venueMidnight } from './support/analytics-fixtures';
import { createTestApp, TestApp } from './support/test-app';

interface SummaryBody {
  period: string;
  from: string;
  to: string;
  recovered_revenue_minor: number;
  saved_items_count: number;
  currency: string;
  generated_at: string;
  cached: boolean;
}

describe('Analytics summary: GET /v1/venue/analytics/summary', () => {
  let t: TestApp;
  let venueId: string;
  let adminToken: string;
  let cashierToken: string;

  beforeAll(async () => {
    t = await createTestApp();
  });

  afterAll(async () => {
    await t.close();
  });

  async function venueWithAdmin(timezone: string, login: string): Promise<{ venueId: string; token: string }> {
    const id = await t.createVenue({ name: `Заклад ${login}`, timezone });
    await t.createStaff({ venueId: id, login, role: 'admin' });
    return { venueId: id, token: (await t.login(login)).access_token };
  }

  async function lotFor(venue: string): Promise<string> {
    return insertLot(t.pool, { venueId: venue, quantity: 0, status: 'sold_out', pickupFrom: new Date(Date.now() - 40 * 24 * HOUR), pickupTo: new Date(Date.now() + HOUR) });
  }

  beforeEach(async () => {
    await t.reset();
    ({ venueId, token: adminToken } = await venueWithAdmin('Europe/Kyiv', 'admin.iryna'));
    await t.createStaff({ venueId, login: 'cashier.olena', role: 'cashier' });
    cashierToken = (await t.login('cashier.olena')).access_token;
  });

  const summary = (period: string, token = adminToken) =>
    t.http().get(`/v1/venue/analytics/summary?period=${period}`).set('Authorization', `Bearer ${token}`);

  it('sums confirmed and redeemed orders of the period, only of this venue', async () => {
    const lot = await lotFor(venueId);
    const cashierId = await t.createStaff({ venueId, login: 'cashier.petro', role: 'cashier' });
    const now = Date.now();
    await insertOrder(t.pool, { venueId, lotId: lot, quantity: 2, unitPriceMinor: 4500, purchasedAt: new Date(now - 60 * SECOND) });
    await insertOrder(t.pool, { venueId, lotId: lot, quantity: 1, unitPriceMinor: 3000, purchasedAt: new Date(now - 120 * SECOND), redeemed: { at: new Date(now - 30 * SECOND), cashierId } });
    await insertOrder(t.pool, { venueId, lotId: lot, quantity: 4, unitPriceMinor: 1000, purchasedAt: new Date(now - 10 * 24 * HOUR) });
    const other = await venueWithAdmin('Europe/Kyiv', 'admin.other');
    await insertOrder(t.pool, { venueId: other.venueId, lotId: await lotFor(other.venueId), quantity: 9, unitPriceMinor: 9900, purchasedAt: new Date(now - 60 * SECOND) });

    const week = (await summary('week').expect(200)).body as SummaryBody;
    expect(week).toMatchObject({ period: 'week', recovered_revenue_minor: 12000, saved_items_count: 3, currency: 'UAH', cached: false });
    const month = (await summary('month').expect(200)).body as SummaryBody;
    expect(month).toMatchObject({ recovered_revenue_minor: 16000, saved_items_count: 7 });
  });

  it('returns zeros when nothing was sold', async () => {
    const body = (await summary('day').expect(200)).body as SummaryBody;
    expect(body).toMatchObject({ recovered_revenue_minor: 0, saved_items_count: 0 });
  });

  it.each(['Pacific/Auckland', 'Pacific/Honolulu'])('starts the day at midnight of the venue time zone (%s)', async (timezone) => {
    const venue = await venueWithAdmin(timezone, `admin.${timezone.split('/')[1]?.toLowerCase() ?? 'tz'}`);
    const lot = await lotFor(venue.venueId);
    const midnight = await venueMidnight(t.pool, timezone);
    await insertOrder(t.pool, { venueId: venue.venueId, lotId: lot, quantity: 1, unitPriceMinor: 100, purchasedAt: midnight });
    await insertOrder(t.pool, { venueId: venue.venueId, lotId: lot, quantity: 1, unitPriceMinor: 1000, purchasedAt: new Date(midnight.getTime() - SECOND) });

    const day = (await summary('day', venue.token).expect(200)).body as SummaryBody;
    expect(day).toMatchObject({ recovered_revenue_minor: 100, saved_items_count: 1 });
    expect(new Date(day.from).getTime()).toBe(midnight.getTime());
    const week = (await summary('week', venue.token).expect(200)).body as SummaryBody;
    expect(week.recovered_revenue_minor).toBe(1100);
    expect(new Date(week.from).getTime()).toBe((await venueMidnight(t.pool, timezone, 6)).getTime());
  });

  it('rejects a missing or unknown period', async () => {
    await summary('year').expect(400);
    await t.http().get('/v1/venue/analytics/summary').set('Authorization', `Bearer ${adminToken}`).expect(400);
  });

  it('is for the admin only', async () => {
    await t.http().get('/v1/venue/analytics/summary?period=day').expect(401);
    await summary('day', cashierToken).expect(403);
  });
});
