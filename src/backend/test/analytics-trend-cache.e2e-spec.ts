import { HOUR, insertLot, insertOrder, venueMidnight } from './support/analytics-fixtures';
import { createTestApp, TestApp } from './support/test-app';

interface TrendBody {
  from: string;
  to: string;
  currency: string;
  points: { date: string; revenue_minor: number; items_count: number }[];
}

interface ErrorBody {
  code: string;
  details?: { fields: { field: string; issue: string }[] };
}

describe('Analytics: sales trend and the Redis cache', () => {
  let t: TestApp;
  let venueId: string;
  let adminToken: string;
  let cashierToken: string;
  let lotId: string;

  beforeAll(async () => {
    t = await createTestApp();
  });

  afterAll(async () => {
    await t.close();
  });

  beforeEach(async () => {
    await t.reset();
    venueId = await t.createVenue({ timezone: 'Europe/Kyiv' });
    await t.createStaff({ venueId, login: 'admin.iryna', role: 'admin' });
    await t.createStaff({ venueId, login: 'cashier.olena', role: 'cashier' });
    adminToken = (await t.login('admin.iryna')).access_token;
    cashierToken = (await t.login('cashier.olena')).access_token;
    lotId = await insertLot(t.pool, { venueId, quantity: 0, status: 'sold_out', pickupFrom: new Date(Date.now() - 40 * 24 * HOUR), pickupTo: new Date(Date.now() + HOUR) });
  });

  const get = (path: string, token = adminToken) => t.http().get(path).set('Authorization', `Bearer ${token}`);

  async function localDate(daysAgo: number): Promise<string> {
    const result = await t.pool.query<{ d: string }>(`SELECT to_char((now() AT TIME ZONE 'Europe/Kyiv')::date - $1::int, 'YYYY-MM-DD') AS d`, [daysAgo]);
    return result.rows[0]?.d ?? '';
  }

  describe('GET /v1/venue/analytics/sales-trend', () => {
    it('returns every day of the period, zeros where nothing was sold', async () => {
      const twoDaysAgo = await venueMidnight(t.pool, 'Europe/Kyiv', 2);
      await insertOrder(t.pool, { venueId, lotId, quantity: 2, unitPriceMinor: 4500, purchasedAt: new Date(twoDaysAgo.getTime() + HOUR) });
      await insertOrder(t.pool, { venueId, lotId, quantity: 1, unitPriceMinor: 1000, purchasedAt: new Date(twoDaysAgo.getTime() + 23 * HOUR) });
      await insertOrder(t.pool, { venueId, lotId, quantity: 1, unitPriceMinor: 700, purchasedAt: await venueMidnight(t.pool, 'Europe/Kyiv', 0) });
      const from = await localDate(6);
      const to = await localDate(0);

      const body = (await get(`/v1/venue/analytics/sales-trend?from=${from}&to=${to}`).expect(200)).body as TrendBody;

      expect(body).toMatchObject({ from, to, currency: 'UAH' });
      expect(body.points).toHaveLength(7);
      expect(body.points[0]?.date).toBe(from);
      expect(body.points[4]).toEqual({ date: await localDate(2), revenue_minor: 10000, items_count: 3 });
      expect(body.points[6]).toEqual({ date: to, revenue_minor: 700, items_count: 1 });
      expect(body.points.filter((p) => p.revenue_minor === 0)).toHaveLength(5);
    });

    it('accepts 90 days and rejects 91, a reversed period and an impossible date', async () => {
      await get('/v1/venue/analytics/sales-trend?from=2026-01-01&to=2026-03-31').expect(200);
      const tooLong = (await get('/v1/venue/analytics/sales-trend?from=2026-01-01&to=2026-04-01').expect(400)).body as ErrorBody;
      expect(tooLong.details?.fields).toEqual([{ field: 'to', issue: 'period must not exceed 90 days' }]);
      await get('/v1/venue/analytics/sales-trend?from=2026-03-02&to=2026-03-01').expect(400);
      await get('/v1/venue/analytics/sales-trend?from=2026-02-30&to=2026-03-01').expect(400);
      await get('/v1/venue/analytics/sales-trend?from=2026-1-1&to=2026-03-01').expect(400);
      await get('/v1/venue/analytics/sales-trend?to=2026-03-01').expect(400);
    });

    it('is for the admin only', async () => {
      await t.http().get('/v1/venue/analytics/sales-trend?from=2026-01-01&to=2026-01-02').expect(401);
      await get('/v1/venue/analytics/sales-trend?from=2026-01-01&to=2026-01-02', cashierToken).expect(403);
    });
  });

  describe('cache-aside (SRS-FUN-31)', () => {
    it('serves the second summary from Redis with a 300 s TTL, the stale value until it expires', async () => {
      await insertOrder(t.pool, { venueId, lotId, quantity: 1, unitPriceMinor: 4500, purchasedAt: new Date(Date.now() - 60_000) });
      const first = (await get('/v1/venue/analytics/summary?period=week').expect(200)).body as { cached: boolean; recovered_revenue_minor: number };
      expect(first).toMatchObject({ cached: false, recovered_revenue_minor: 4500 });

      await insertOrder(t.pool, { venueId, lotId, quantity: 1, unitPriceMinor: 1000, purchasedAt: new Date(Date.now() - 30_000) });
      const second = (await get('/v1/venue/analytics/summary?period=week').expect(200)).body as { cached: boolean; recovered_revenue_minor: number };
      expect(second).toMatchObject({ cached: true, recovered_revenue_minor: 4500 });

      const ttl = await t.redis.ttl(`analytics:${venueId}:summary:week`);
      expect(ttl).toBeGreaterThan(295);
      expect(ttl).toBeLessThanOrEqual(300);
    });

    it('caches the trend per period', async () => {
      await get('/v1/venue/analytics/sales-trend?from=2026-01-01&to=2026-01-07').expect(200);
      expect(await t.redis.ttl(`analytics:${venueId}:trend:2026-01-01:2026-01-07`)).toBeGreaterThan(295);
    });

    it('keeps venues apart in the cache', async () => {
      await insertOrder(t.pool, { venueId, lotId, quantity: 1, unitPriceMinor: 4500, purchasedAt: new Date(Date.now() - 60_000) });
      await get('/v1/venue/analytics/summary?period=day').expect(200);
      const other = await t.createVenue({ name: 'Інший заклад' });
      await t.createStaff({ venueId: other, login: 'admin.other', role: 'admin' });
      const otherToken = (await t.login('admin.other')).access_token;
      const body = (await get('/v1/venue/analytics/summary?period=day', otherToken).expect(200)).body as { recovered_revenue_minor: number; cached: boolean };
      expect(body).toMatchObject({ recovered_revenue_minor: 0, cached: false });
    });

    it('still answers from PostgreSQL when Redis is down', async () => {
      await insertOrder(t.pool, { venueId, lotId, quantity: 3, unitPriceMinor: 1000, purchasedAt: new Date(Date.now() - 60_000) });
      t.redis.disconnect();
      try {
        const body = (await get('/v1/venue/analytics/summary?period=day').expect(200)).body as { recovered_revenue_minor: number; cached: boolean };
        expect(body).toMatchObject({ recovered_revenue_minor: 3000, cached: false });
        const from = await localDate(1);
        await get(`/v1/venue/analytics/sales-trend?from=${from}&to=${await localDate(0)}`).expect(200);
      } finally {
        await t.redis.connect();
      }
    });
  });
});
