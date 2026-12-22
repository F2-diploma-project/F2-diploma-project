import { DAY, HOUR, insertLot, insertMenuItem, insertOrder, SECOND, venueMidnight } from './support/analytics-fixtures';
import { createTestApp, TestApp } from './support/test-app';

interface SaleBody {
  order_id: string;
  lot_name: string;
  quantity: number;
  unit_price_minor: number;
  total_minor: number;
  purchased_at: string;
  purchased_date: string;
  photo_url: string | null;
  pickup_to: string;
  state: string;
  redeemed_at: string | null;
}

interface JournalBody {
  from: string;
  to: string;
  currency: string;
  totals: { orders_count: number; items_count: number; revenue_minor: number; redeemed_items_count: number; not_picked_up_count: number };
  days: { date: string; orders_count: number; items_count: number; revenue_minor: number }[];
  items: SaleBody[];
  next_cursor: string | null;
}

describe('Sales journal: GET /v1/venue/analytics/sales', () => {
  let t: TestApp;
  let venueId: string;
  let adminToken: string;
  let cashierToken: string;
  let cashierId: string;
  let today: string;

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
    cashierId = await t.createStaff({ venueId, login: 'cashier.olena', role: 'cashier' });
    adminToken = (await t.login('admin.iryna')).access_token;
    cashierToken = (await t.login('cashier.olena')).access_token;
    const result = await t.pool.query<{ d: string }>(`SELECT to_char((now() AT TIME ZONE 'Europe/Kyiv')::date, 'YYYY-MM-DD') AS d`);
    today = result.rows[0]?.d ?? '';
  });

  const get = (query: string, token = adminToken) => t.http().get(`/v1/venue/analytics/sales?${query}`).set('Authorization', `Bearer ${token}`);

  it('lists every sale of the period with what, how many, price, total, time and pickup state', async () => {
    const now = Date.now();
    const midnight = await venueMidnight(t.pool, 'Europe/Kyiv');
    const ended = await insertLot(t.pool, { venueId, name: 'Круасан з маслом', quantity: 0, status: 'sold_out', pickupFrom: midnight, pickupTo: new Date(now - SECOND) });
    const open = await insertLot(t.pool, { venueId, name: 'Сирник', quantity: 3, pickupFrom: midnight, pickupTo: new Date(now + 2 * HOUR) });
    const redeemedId = await insertOrder(t.pool, { venueId, lotId: ended, quantity: 2, unitPriceMinor: 4500, purchasedAt: new Date(now - 3 * 60 * SECOND), redeemed: { at: new Date(now - 2 * 60 * SECOND), cashierId } });
    const lostId = await insertOrder(t.pool, { venueId, lotId: ended, quantity: 1, unitPriceMinor: 4500, purchasedAt: new Date(now - 2 * 60 * SECOND) });
    const waitingId = await insertOrder(t.pool, { venueId, lotId: open, quantity: 3, unitPriceMinor: 2000, purchasedAt: new Date(now - 60 * SECOND) });
    await insertOrder(t.pool, { venueId, lotId: open, quantity: 1, unitPriceMinor: 2000, purchasedAt: new Date(midnight.getTime() - SECOND) });

    const body = (await get(`from=${today}&to=${today}`).expect(200)).body as JournalBody;

    expect(body).toMatchObject({ from: today, to: today, currency: 'UAH', totals: { orders_count: 3, items_count: 6, revenue_minor: 19500, redeemed_items_count: 2, not_picked_up_count: 1 }, next_cursor: null });
    expect(body.days).toEqual([{ date: today, orders_count: 3, items_count: 6, revenue_minor: 19500 }]);
    expect(body.items.every((s) => s.purchased_date === today)).toBe(true);
    expect(body.items.map((s) => [s.order_id, s.state])).toEqual([
      [waitingId, 'awaiting'],
      [lostId, 'not_picked_up'],
      [redeemedId, 'redeemed'],
    ]);
    expect(body.items[2]).toMatchObject({ lot_name: 'Круасан з маслом', quantity: 2, unit_price_minor: 4500, total_minor: 9000 });
    expect(body.items[2]?.redeemed_at).not.toBeNull();
    expect(body.items[0]?.redeemed_at).toBeNull();
  });

  it('pages without gaps or repeats and keeps the totals of the whole period', async () => {
    const lot = await insertLot(t.pool, { venueId, quantity: 0, status: 'sold_out', pickupFrom: new Date(Date.now() - HOUR), pickupTo: new Date(Date.now() + HOUR) });
    const same = new Date(Date.now() - 60 * SECOND);
    const ids = [];
    for (let i = 0; i < 5; i++) ids.push(await insertOrder(t.pool, { venueId, lotId: lot, quantity: 1, unitPriceMinor: 1000, purchasedAt: same }));

    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const query: string = `from=${today}&to=${today}&limit=2${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`;
      const page = (await get(query).expect(200)).body as JournalBody;
      expect(page.totals).toEqual({ orders_count: 5, items_count: 5, revenue_minor: 5000, redeemed_items_count: 0, not_picked_up_count: 0 });
      expect(page.items.length).toBeLessThanOrEqual(2);
      seen.push(...page.items.map((s) => s.order_id));
      cursor = page.next_cursor;
    } while (cursor !== null);
    expect([...seen].sort()).toEqual([...ids].sort());
  });

  it('filters the list by pickup state and keeps totals and day sums of the whole period', async () => {
    const now = Date.now();
    const midnight = await venueMidnight(t.pool, 'Europe/Kyiv');
    const ended = await insertLot(t.pool, { venueId, quantity: 0, status: 'sold_out', pickupFrom: new Date(midnight.getTime() - DAY), pickupTo: new Date(now - SECOND) });
    const open = await insertLot(t.pool, { venueId, quantity: 3, pickupFrom: midnight, pickupTo: new Date(now + 2 * HOUR) });
    const yesterday = new Date(midnight.getTime() - 2 * HOUR);
    const redeemedId = await insertOrder(t.pool, { venueId, lotId: ended, quantity: 2, unitPriceMinor: 1000, purchasedAt: yesterday, redeemed: { at: new Date(yesterday.getTime() + SECOND), cashierId } });
    const lostId = await insertOrder(t.pool, { venueId, lotId: ended, quantity: 1, unitPriceMinor: 1000, purchasedAt: new Date(now - 2 * 60 * SECOND) });
    const waitingId = await insertOrder(t.pool, { venueId, lotId: open, quantity: 1, unitPriceMinor: 3000, purchasedAt: new Date(now - 60 * SECOND) });
    const yesterdayDate = (await t.pool.query<{ d: string }>(`SELECT to_char((now() AT TIME ZONE 'Europe/Kyiv')::date - 1, 'YYYY-MM-DD') AS d`)).rows[0]?.d ?? '';
    const period = `from=${yesterdayDate}&to=${today}`;

    const only = async (state: string) => ((await get(`${period}&state=${state}`).expect(200)).body as JournalBody);
    expect((await only('redeemed')).items.map((s) => s.order_id)).toEqual([redeemedId]);
    expect((await only('not_picked_up')).items.map((s) => s.order_id)).toEqual([lostId]);
    const awaiting = await only('awaiting');
    expect(awaiting.items.map((s) => s.order_id)).toEqual([waitingId]);
    expect(awaiting.totals).toEqual({ orders_count: 3, items_count: 4, revenue_minor: 6000, redeemed_items_count: 2, not_picked_up_count: 1 });
    expect(awaiting.days).toEqual([
      { date: today, orders_count: 2, items_count: 2, revenue_minor: 4000 },
      { date: yesterdayDate, orders_count: 1, items_count: 2, revenue_minor: 2000 },
    ]);
    const all = (await get(period).expect(200)).body as JournalBody;
    expect(all.items.map((s) => s.purchased_date)).toEqual([today, today, yesterdayDate]);
    await get(`${period}&state=lost`).expect(400);
  });

  it('shows the photo of the menu item the lot was made from', async () => {
    const item = await insertMenuItem(t.pool, venueId, 'https://cdn.example/croissant.jpg');
    const withPhoto = await insertLot(t.pool, { venueId, quantity: 1, menuItemId: item, pickupFrom: new Date(Date.now() - HOUR), pickupTo: new Date(Date.now() + HOUR) });
    const without = await insertLot(t.pool, { venueId, quantity: 1, pickupFrom: new Date(Date.now() - HOUR), pickupTo: new Date(Date.now() + HOUR) });
    await insertOrder(t.pool, { venueId, lotId: withPhoto, quantity: 1, unitPriceMinor: 1000, purchasedAt: new Date(Date.now() - 2 * 60 * SECOND) });
    await insertOrder(t.pool, { venueId, lotId: without, quantity: 1, unitPriceMinor: 1000, purchasedAt: new Date(Date.now() - 60 * SECOND) });
    const body = (await get(`from=${today}&to=${today}`).expect(200)).body as JournalBody;
    expect(body.items.map((s) => s.photo_url)).toEqual([null, 'https://cdn.example/croissant.jpg']);
  });

  it('shows only this venue', async () => {
    const other = await t.createVenue({ name: 'Інший' });
    const lot = await insertLot(t.pool, { venueId: other, quantity: 0, status: 'sold_out', pickupFrom: new Date(Date.now() - HOUR), pickupTo: new Date(Date.now() + HOUR) });
    await insertOrder(t.pool, { venueId: other, lotId: lot, quantity: 1, unitPriceMinor: 1000, purchasedAt: new Date(Date.now() - 60 * SECOND) });
    const body = (await get(`from=${today}&to=${today}`).expect(200)).body as JournalBody;
    expect(body.items).toEqual([]);
    expect(body.totals.orders_count).toBe(0);
  });

  it('validates the period, the page size and the cursor', async () => {
    await get('from=2026-01-01&to=2026-01-31').expect(200);
    await get('from=2026-01-01&to=2026-02-01').expect(400);
    await get('from=2026-01-02&to=2026-01-01').expect(400);
    await get('from=2026-01-01').expect(400);
    await get('from=2026-01-01&to=2026-01-02&limit=0').expect(400);
    await get('from=2026-01-01&to=2026-01-02&limit=101').expect(400);
    await get('from=2026-01-01&to=2026-01-02&cursor=not-a-cursor').expect(400);
    await get('from=2026-01-01&to=2026-01-02&unknown=1').expect(400);
  });

  it('is for the admin only', async () => {
    await t.http().get('/v1/venue/analytics/sales?from=2026-01-01&to=2026-01-02').expect(401);
    await get('from=2026-01-01&to=2026-01-02', cashierToken).expect(403);
  });
});
