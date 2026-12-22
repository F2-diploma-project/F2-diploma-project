import { DAY, HOUR, insertLot, insertMenuItem, insertOrder, SECOND, venueMidnight } from './support/analytics-fixtures';
import { createTestApp, TestApp } from './support/test-app';

interface Counts {
  offered: number;
  sold: number;
  redeemed: number;
  not_picked_up: number;
  unsold: number;
  on_sale: number;
  sold_minor: number;
  unsold_minor: number;
}

interface ReportItem extends Counts {
  lot_id: string;
  lot_name: string;
  photo_url: string | null;
  pickup_ended: boolean;
  withdrawn: boolean;
}

interface ReportBody {
  date: string;
  currency: string;
  totals: Counts;
  items: ReportItem[];
}

describe('Shift report: GET /v1/venue/analytics/shift-report', () => {
  let t: TestApp;
  let venueId: string;
  let adminToken: string;
  let cashierToken: string;
  let cashierId: string;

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
  });

  const get = (query = '', token = adminToken) => t.http().get(`/v1/venue/analytics/shift-report${query}`).set('Authorization', `Bearer ${token}`);

  async function localDate(daysAgo: number): Promise<string> {
    const result = await t.pool.query<{ d: string }>(`SELECT to_char((now() AT TIME ZONE 'Europe/Kyiv')::date - $1::int, 'YYYY-MM-DD') AS d`, [daysAgo]);
    return result.rows[0]?.d ?? '';
  }

  /** Reference lots of test cases TC-11: A ended, B sold out, C withdrawn, D still on sale, E draft, G yesterday. */
  async function seedDay(): Promise<Record<string, string>> {
    const now = Date.now();
    const midnight = await venueMidnight(t.pool, 'Europe/Kyiv');
    const dayEnd = new Date(midnight.getTime() + DAY - SECOND);
    const sold = async (lotId: string, quantity: number, price: number, redeemed: boolean) =>
      insertOrder(t.pool, { venueId, lotId, quantity, unitPriceMinor: price, purchasedAt: new Date(now - 5 * 60 * SECOND), ...(redeemed ? { redeemed: { at: new Date(now - 60 * SECOND), cashierId } } : {}) });

    const a = await insertLot(t.pool, { venueId, name: 'A Круасан', priceMinor: 5000, quantity: 4, status: 'active', pickupFrom: midnight, pickupTo: new Date(now - SECOND) });
    for (let i = 0; i < 4; i++) await sold(a, 1, 5000, true);
    await sold(a, 2, 5000, false);
    const b = await insertLot(t.pool, { venueId, name: 'B Сирник', priceMinor: 3000, quantity: 0, status: 'sold_out', pickupFrom: midnight, pickupTo: new Date(now - SECOND) });
    await sold(b, 5, 3000, true);
    const c = await insertLot(t.pool, { venueId, name: 'C Кекс', priceMinor: 2000, quantity: 3, status: 'withdrawn', pickupFrom: midnight, pickupTo: dayEnd });
    const d = await insertLot(t.pool, { venueId, name: 'D Пиріг', priceMinor: 4000, quantity: 2, status: 'active', pickupFrom: midnight, pickupTo: dayEnd });
    await sold(d, 1, 4000, false);
    await insertLot(t.pool, { venueId, name: 'E Чернетка', quantity: 9, status: 'draft', pickupFrom: midnight, pickupTo: dayEnd });
    const g = await insertLot(t.pool, { venueId, name: 'G Вчорашній', priceMinor: 1000, quantity: 1, status: 'active', pickupFrom: new Date(midnight.getTime() - 3 * HOUR), pickupTo: new Date(midnight.getTime() - SECOND) });
    const other = await t.createVenue({ name: 'Інший' });
    await insertLot(t.pool, { venueId: other, name: 'F Чужий', quantity: 5, status: 'active', pickupFrom: midnight, pickupTo: new Date(now - SECOND) });
    return { a, b, c, d, g };
  }

  it('counts offered, sold, given out, not picked up and unsold for every lot of today', async () => {
    const lots = await seedDay();
    const body = (await get().expect(200)).body as ReportBody;

    expect(body.date).toBe(await localDate(0));
    expect(body.currency).toBe('UAH');
    const byName = new Map(body.items.map((i) => [i.lot_name, i]));
    expect([...byName.keys()]).toEqual(['A Круасан', 'B Сирник', 'C Кекс', 'D Пиріг']);
    expect(byName.get('A Круасан')).toMatchObject({ lot_id: lots.a, offered: 10, sold: 6, redeemed: 4, not_picked_up: 2, unsold: 4, on_sale: 0, sold_minor: 30000, unsold_minor: 20000, pickup_ended: true, withdrawn: false });
    expect(byName.get('B Сирник')).toMatchObject({ offered: 5, sold: 5, redeemed: 5, not_picked_up: 0, unsold: 0, on_sale: 0, sold_minor: 15000, unsold_minor: 0 });
    expect(byName.get('C Кекс')).toMatchObject({ offered: 3, sold: 0, unsold: 3, on_sale: 0, unsold_minor: 6000, pickup_ended: false, withdrawn: true });
    expect(byName.get('D Пиріг')).toMatchObject({ offered: 3, sold: 1, redeemed: 0, not_picked_up: 0, unsold: 0, on_sale: 2, sold_minor: 4000, unsold_minor: 0, pickup_ended: false });
    expect(body.totals).toEqual({ offered: 21, sold: 12, redeemed: 9, not_picked_up: 2, unsold: 7, on_sale: 2, sold_minor: 49000, unsold_minor: 26000 });
  });

  it('puts a lot on the day its pickup window ends in the venue time zone', async () => {
    const lots = await seedDay();
    const body = (await get(`?date=${await localDate(1)}`).expect(200)).body as ReportBody;
    expect(body.items.map((i) => i.lot_id)).toEqual([lots.g]);
    expect(body.items[0]).toMatchObject({ offered: 1, unsold: 1, unsold_minor: 1000 });
  });

  it('shows the photo of the menu item the lot was made from', async () => {
    const midnight = await venueMidnight(t.pool, 'Europe/Kyiv');
    const item = await insertMenuItem(t.pool, venueId, 'https://cdn.example/bread.jpg');
    await insertLot(t.pool, { venueId, name: 'A', quantity: 1, menuItemId: item, pickupFrom: midnight, pickupTo: new Date(midnight.getTime() + DAY - SECOND) });
    await insertLot(t.pool, { venueId, name: 'B', quantity: 1, pickupFrom: midnight, pickupTo: new Date(midnight.getTime() + DAY - SECOND) });
    const body = (await get().expect(200)).body as ReportBody;
    expect(body.items.map((i) => i.photo_url)).toEqual(['https://cdn.example/bread.jpg', null]);
  });

  it('marks each surprise position with is_surprise and its staff photo; no separate surprises summary (TC-12.1, PRD 4.15)', async () => {
    const midnight = await venueMidnight(t.pool, 'Europe/Kyiv');
    const fileId = '0193a0c2-0000-7000-8000-000000000003';
    const surprise = await insertLot(t.pool, {
      venueId, name: 'A Сюрприз · Випічка', priceMinor: 13000, quantity: 2, pickupFrom: midnight, pickupTo: new Date(midnight.getTime() + DAY - SECOND),
      surprise: { hint: 'Випічка', valueMinor: 26000, photoKey: `lot-photos/${venueId}/${fileId}.jpg` },
    });
    await insertLot(t.pool, { venueId, name: 'B Круасан', quantity: 1, pickupFrom: midnight, pickupTo: new Date(midnight.getTime() + DAY - SECOND) });
    const response = await get().expect(200);
    const body = response.body as ReportBody & Record<string, unknown>;
    expect(body).not.toHaveProperty('surprises');
    expect(body.items.map((i) => (i as unknown as { is_surprise: boolean }).is_surprise)).toEqual([true, false]);
    expect(body.items[0]?.photo_url).toBe(`/v1/venue/lots/${surprise}/photo?v=${fileId}`);
    expect(JSON.stringify(body)).not.toContain('menu_item_ids');
  });

  it('returns an empty report for a day without lots', async () => {
    const body = (await get(`?date=${await localDate(5)}`).expect(200)).body as ReportBody;
    expect(body.items).toEqual([]);
    expect(body.totals).toEqual({ offered: 0, sold: 0, redeemed: 0, not_picked_up: 0, unsold: 0, on_sale: 0, sold_minor: 0, unsold_minor: 0 });
  });

  it('rejects a future day, a day older than 90 days and a malformed date', async () => {
    await get(`?date=${await localDate(90)}`).expect(200);
    await get(`?date=${await localDate(91)}`).expect(400);
    await get(`?date=${await localDate(-1)}`).expect(400);
    await get('?date=2026-02-30').expect(400);
    await get('?date=yesterday').expect(400);
  });

  it('is for the admin only', async () => {
    await t.http().get('/v1/venue/analytics/shift-report').expect(401);
    await get('', cashierToken).expect(403);
  });
});
