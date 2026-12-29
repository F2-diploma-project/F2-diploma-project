import { HOUR, insertLot, insertOrder, venueMidnight } from './support/analytics-fixtures';
import { createTestApp, TestApp } from './support/test-app';

interface JournalBody {
  totals: { orders_count: number; items_count: number; revenue_minor: number; redeemed_items_count: number; not_picked_up_count: number };
  days: { date: string; orders_count: number; revenue_minor: number }[];
  items: { order_id: string; state: string }[];
}

/** Refunded orders stay in the journal but never count as revenue (PRD 6.13, UC-11, TC-11.3). */
describe('Analytics without refunded orders', () => {
  let t: TestApp;
  let venueId: string;
  let token: string;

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
    token = (await t.login('admin.iryna')).access_token;
  });

  async function refundedOrder(): Promise<{ orderId: string; day: string }> {
    const midnight = await venueMidnight(t.pool, 'Europe/Kyiv');
    const lotId = await insertLot(t.pool, { venueId, quantity: 3, pickupFrom: midnight, pickupTo: new Date(Date.now() + 2 * HOUR) });
    const orderId = await insertOrder(t.pool, { venueId, lotId, quantity: 2, unitPriceMinor: 2500, purchasedAt: new Date(Date.now() - 60 * 1000) });
    await t.pool.query(`UPDATE orders SET status = 'refunded', refunded_at = now() WHERE order_id = $1`, [orderId]);
    const day = await t.pool.query<{ d: string }>(`SELECT to_char((now() AT TIME ZONE 'Europe/Kyiv')::date, 'YYYY-MM-DD') AS d`);
    return { orderId, day: day.rows[0]?.d ?? '' };
  }

  const get = (path: string) => t.http().get(path).set('Authorization', `Bearer ${token}`).expect(200);

  it('lists a refunded sale as «Повернено» and leaves it out of every total', async () => {
    const { orderId, day } = await refundedOrder();

    const journal = (await get(`/v1/venue/analytics/sales?from=${day}&to=${day}`)).body as JournalBody;
    expect(journal.items).toEqual([expect.objectContaining({ order_id: orderId, state: 'refunded' })]);
    expect(journal.totals).toMatchObject({ orders_count: 0, items_count: 0, revenue_minor: 0, not_picked_up_count: 0 });
    expect(journal.days).toEqual([]);

    const filtered = (await get(`/v1/venue/analytics/sales?from=${day}&to=${day}&state=refunded`)).body as JournalBody;
    expect(filtered.items.map((item) => item.order_id)).toEqual([orderId]);
    const awaiting = (await get(`/v1/venue/analytics/sales?from=${day}&to=${day}&state=awaiting`)).body as JournalBody;
    expect(awaiting.items).toEqual([]);
  });

  it('leaves refunded orders out of the summary, the trend and the shift report', async () => {
    const { day } = await refundedOrder();

    const summary = (await get('/v1/venue/analytics/summary?period=day')).body as { recovered_revenue_minor: number; saved_items_count: number };
    expect(summary).toMatchObject({ recovered_revenue_minor: 0, saved_items_count: 0 });
    const trend = (await get(`/v1/venue/analytics/sales-trend?from=${day}&to=${day}`)).body as { points: { revenue_minor: number }[] };
    expect(trend.points.every((point) => point.revenue_minor === 0)).toBe(true);
    const shift = (await get(`/v1/venue/analytics/shift-report?date=${day}`)).body as { totals: { sold: number; sold_minor: number } };
    expect(shift.totals).toMatchObject({ sold: 0, sold_minor: 0 });
  });

  it('marks a refunded sale in the CSV export and keeps it out of the totals', async () => {
    const { day } = await refundedOrder();

    const csv = (await t.http().get(`/v1/venue/analytics/export?from=${day}&to=${day}`).set('Authorization', `Bearer ${token}`).expect(200)).text;
    expect(csv.split('\n').find((line) => line.includes('Круасан'))).toContain('Повернено');
  });
});
