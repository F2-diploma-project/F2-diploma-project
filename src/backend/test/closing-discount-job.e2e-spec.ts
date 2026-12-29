import { randomUUID } from 'node:crypto';
import { createApiKey } from '../src/cli/api-key-setup';
import { ClosingDiscountUseCase } from '../src/closing-discount-worker/closing-discount.use-case';
import { createTestApp, TestApp } from './support/test-app';

interface LotRow {
  base_price_minor: number;
  closing_discount_percent: number | null;
  version: number;
  updated_at: Date;
}

interface FeedLot {
  id: string;
  base_price_minor: number;
  closing_discount_percent: number | null;
  next_price_minor: number | null;
  next_price_at: string | null;
}

const HOUR = 60 * 60 * 1000;
const inHours = (hours: number): string => new Date(Date.now() + hours * HOUR).toISOString();
// A pinned clock in the past (winter, Kyiv = UTC+2): lots created now still have pickup ahead of it.
const at = (kyivTime: string): Date => new Date(`2026-12-01T${kyivTime}:00+02:00`);

describe('«Знижка до закриття» job (PRD 6, FR-CD-04/05/07/08/10)', () => {
  let t: TestApp;
  let venueId: string;
  let token: string;
  let adminToken: string;
  let apiKey: string;
  let job: ClosingDiscountUseCase;

  beforeAll(async () => {
    t = await createTestApp();
    job = new ClosingDiscountUseCase(t.pool);
  });

  afterAll(async () => {
    await t.close();
  });

  const bearer = (value = token): [string, string] => ['Authorization', `Bearer ${value}`];

  beforeEach(async () => {
    await t.reset();
    venueId = await t.createVenue();
    await t.createStaff({ venueId, login: 'cashier.olena', role: 'cashier' });
    await t.createStaff({ venueId, login: 'admin.maria', role: 'admin' });
    token = (await t.login('cashier.olena')).access_token;
    adminToken = (await t.login('admin.maria')).access_token;
    apiKey = (await createApiKey(t.pool, 'b2c-module')).key;
    await t.http()
      .put('/v1/venue/closing-discount')
      .set(...bearer(adminToken))
      .send({ enabled: true, steps: [{ starts_at: '20:00', percent: 30 }, { starts_at: '21:00', percent: 50 }] })
      .expect(200);
  });

  async function menuItem(price: number, cost: number | null = null): Promise<string> {
    const category = await t.pool.query<{ id: string }>(`INSERT INTO categories (venue_id, name) VALUES ($1, $2) RETURNING id`, [
      venueId,
      randomUUID(),
    ]);
    const item = await t.pool.query<{ id: string }>(
      `INSERT INTO menu_items (venue_id, category_id, name, base_price_minor, cost_price_minor) VALUES ($1, $2, 'Позиція', $3, $4) RETURNING id`,
      [venueId, category.rows[0]?.id, price, cost],
    );
    return item.rows[0]?.id ?? '';
  }

  async function activeLot(body: Record<string, unknown>): Promise<string> {
    const created = await t.http()
      .post('/v1/venue/lots')
      .set(...bearer())
      .send({ name: 'Лот', quantity: 3, pickup_from: inHours(1), pickup_to: inHours(3), ...body })
      .expect(201);
    const id = (created.body as { id: string }).id;
    await t.http().post(`/v1/venue/lots/${id}/publish`).set(...bearer()).expect(200);
    return id;
  }

  const row = async (lotId: string): Promise<LotRow> =>
    (
      await t.pool.query<LotRow>('SELECT base_price_minor, closing_discount_percent, version, updated_at FROM lots WHERE id = $1', [lotId])
    ).rows[0] as LotRow;

  it('does nothing before the first step (TC-2.1)', async () => {
    const lot = await activeLot({ menu_item_id: await menuItem(10000), base_price_minor: 9000 });

    expect(await job.run(at('19:59'))).toEqual({ lowered: 0 });
    expect((await row(lot)).base_price_minor).toBe(9000);
  });

  it('lowers active lots off the menu price at each step, once, and shows them in the feed (TC-2.6, TC-2.7, TC-4.3)', async () => {
    const lot = await activeLot({ menu_item_id: await menuItem(10000), base_price_minor: 9000 });
    const before = await row(lot);

    expect(await job.run(at('20:01'))).toEqual({ lowered: 1 });
    const after = await row(lot);
    expect(after).toMatchObject({ base_price_minor: 7000, closing_discount_percent: 30, version: before.version + 1 });
    expect(after.updated_at.getTime()).toBeGreaterThan(before.updated_at.getTime());
    expect(await job.run(at('20:02'))).toEqual({ lowered: 0 });

    const feed = await t.http().get('/v1/lots/feed').query({ updated_since: before.updated_at.toISOString() }).set('X-API-Key', apiKey).expect(200);
    const fed = (feed.body as { items: FeedLot[] }).items.find((item) => item.id === lot);
    expect(fed).toMatchObject({ base_price_minor: 7000, closing_discount_percent: 30 });

    expect(await job.run(at('21:05'))).toEqual({ lowered: 1 });
    expect(await row(lot)).toMatchObject({ base_price_minor: 5000, closing_discount_percent: 50 });
  });

  it('stops at the cost floor and never raises a cheaper lot (TC-2.4, TC-2.5)', async () => {
    const floored = await activeLot({ menu_item_id: await menuItem(10000, 5000), base_price_minor: 9000 }); // floor 5000 at 0 % markup
    await t.http().patch('/v1/venue/pricing-settings').set(...bearer(adminToken)).send({ min_markup_percent: 20 }).expect(200); // floor 6000
    const cheap = await activeLot({ menu_item_id: await menuItem(10000), base_price_minor: 5000 });

    await job.run(at('21:05'));

    expect((await row(floored)).base_price_minor).toBe(6000);
    expect(await row(cheap)).toMatchObject({ base_price_minor: 5000, closing_discount_percent: null });
  });

  it('takes a bundle step off the full bundle price (TC-2.8)', async () => {
    const bundle = await activeLot({
      name: 'Сет',
      base_price_minor: 12000,
      regular_price_minor: 14000,
      bundle_items: [{ name: 'Круасан', quantity: 1 }, { name: 'Кава', quantity: 1 }],
    });

    await job.run(at('21:05'));

    expect((await row(bundle)).base_price_minor).toBe(7000);
  });

  it('leaves drafts, switched-off lots, surprises and venues with the schedule off alone (FR-CD-05, FR-CD-06, TC-3.1)', async () => {
    const item = await menuItem(10000);
    const second = await menuItem(8000);
    const draft = (
      await t.http()
        .post('/v1/venue/lots')
        .set(...bearer())
        .send({ name: 'Чернетка', menu_item_id: item, base_price_minor: 9000, quantity: 1, pickup_from: inHours(1), pickup_to: inHours(3) })
        .expect(201)
    ).body as { id: string };
    const off = await activeLot({ menu_item_id: item, base_price_minor: 9000 });
    const offVersion = (await row(off)).version;
    await t.http().patch(`/v1/venue/lots/${off}`).set(...bearer()).send({ version: offVersion, closing_discount: false }).expect(200);
    const created = await t.http()
      .post('/v1/venue/lots')
      .set(...bearer())
      .send({ is_surprise: true, surprise_hint: 'Випічка', menu_item_ids: [item, second], quantity: 2, pickup_from: inHours(1), pickup_to: inHours(3) })
      .expect(201);
    const surprise = (created.body as { id: string }).id;
    await t.http().post(`/v1/venue/lots/${surprise}/publish`).set(...bearer()).expect(200);
    const surprisePrice = (await row(surprise)).base_price_minor;

    await job.run(at('21:05'));

    expect((await row(draft.id)).base_price_minor).toBe(9000);
    expect((await row(off)).base_price_minor).toBe(9000);
    expect((await row(surprise)).base_price_minor).toBe(surprisePrice);

    const lot = await activeLot({ menu_item_id: item, base_price_minor: 9000 });
    await t.http().put('/v1/venue/closing-discount').set(...bearer(adminToken)).send({ enabled: false, steps: [{ starts_at: '20:00', percent: 30 }] }).expect(200);
    expect(await job.run(at('21:05'))).toEqual({ lowered: 0 });
    expect((await row(lot)).base_price_minor).toBe(9000);
  });

  it('keeps the price of an order confirmed before the step (TC-5.1)', async () => {
    const lot = await activeLot({ menu_item_id: await menuItem(10000), base_price_minor: 9000 });
    const orderId = randomUUID();
    await t.http()
      .post('/v1/orders')
      .set('X-API-Key', apiKey)
      .send({ order_id: orderId, lot_id: lot, quantity: 1, unit_price_minor: 9000, currency: 'UAH', purchased_at: new Date().toISOString() })
      .expect(201);

    await job.run(at('21:05'));

    const order = await t.pool.query<{ unit_price_minor: number }>('SELECT unit_price_minor FROM orders WHERE order_id = $1', [orderId]);
    expect(order.rows[0]?.unit_price_minor).toBe(9000);
    expect((await row(lot)).base_price_minor).toBe(5000);
  });
});
