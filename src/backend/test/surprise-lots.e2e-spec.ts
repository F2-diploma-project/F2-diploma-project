import { catalogRepository } from '../src/catalog/catalog.repository';
import { createApiKey } from '../src/cli/api-key-setup';
import { createTestApp, TestApp } from './support/test-app';

interface SurpriseBody {
  id: string;
  name: string;
  menu_item_id: string | null;
  base_price_minor: number;
  allergens: string[];
  is_bundle: boolean;
  is_surprise: boolean;
  estimated_value_minor: number | null;
  surprise_hint: string | null;
  menu_item_ids: string[];
  estimated_value_manual: boolean;
  price_manual: boolean;
  status: string;
}

const HOUR = 60 * 60 * 1000;
const inHours = (hours: number): string => new Date(Date.now() + hours * HOUR).toISOString();

describe('Surprise lots: create, publish, B2C feed (tracer)', () => {
  let t: TestApp;
  let venueId: string;
  let otherVenueId: string;
  let token: string;
  let apiKey: string;
  let m1: string;
  let m2: string;
  let foreignItem: string;

  beforeAll(async () => {
    t = await createTestApp();
  });

  afterAll(async () => {
    await t.close();
  });

  async function menuItem(forVenue: string, name: string, price: number, allergens: string[]): Promise<string> {
    const category = await t.pool.query<{ id: string }>(
      `INSERT INTO categories (venue_id, name) VALUES ($1, 'Випічка')
       ON CONFLICT (venue_id, name) DO UPDATE SET name = EXCLUDED.name RETURNING id`,
      [forVenue],
    );
    const item = await t.pool.query<{ id: string }>(
      'INSERT INTO menu_items (venue_id, category_id, name, base_price_minor, allergens) VALUES ($1, $2, $3, $4, $5) RETURNING id',
      [forVenue, category.rows[0]?.id, name, price, allergens],
    );
    return item.rows[0]?.id ?? '';
  }

  beforeEach(async () => {
    await t.reset();
    venueId = await t.createVenue();
    otherVenueId = await t.createVenue({ name: 'Інша кав’ярня' });
    await t.createStaff({ venueId, login: 'cashier.olena', role: 'cashier' });
    token = (await t.login('cashier.olena')).access_token;
    apiKey = (await createApiKey(t.pool, 'b2c-module')).key;
    m1 = await menuItem(venueId, 'Круасан з мигдалем', 6000, ['gluten', 'milk']);
    m2 = await menuItem(venueId, 'Тістечко', 4000, ['milk', 'eggs']);
    foreignItem = await menuItem(otherVenueId, 'Чужий круасан', 5000, []);
  });

  const bearer = (): [string, string] => ['Authorization', `Bearer ${token}`];

  function surprise(overrides: Record<string, unknown> = {}): Record<string, unknown> {
    return {
      is_surprise: true,
      surprise_hint: 'Випічка',
      menu_item_ids: [m1, m2],
      quantity: 5,
      pickup_from: inHours(1),
      pickup_to: inHours(3),
      ...overrides,
    };
  }

  const count = async (table: string): Promise<number> =>
    Number((await t.pool.query<{ n: string }>(`SELECT count(*) AS n FROM ${table}`)).rows[0]?.n);

  it('creates a draft surprise priced by the system, publishes it and shows it in the feed without its contents (TC-2.1, TC-2.18, TC-10.1 – TC-10.4)', async () => {
    const created = await t.http().post('/v1/venue/lots').set(...bearer()).send(surprise()).expect(201);
    const lot = created.body as SurpriseBody;
    expect(lot).toMatchObject({
      name: 'Сюрприз · Випічка',
      menu_item_id: null,
      is_bundle: false,
      is_surprise: true,
      surprise_hint: 'Випічка',
      estimated_value_minor: 10000,
      base_price_minor: 5000,
      allergens: ['gluten', 'milk', 'eggs'],
      estimated_value_manual: false,
      price_manual: false,
      status: 'draft',
    });
    expect([...lot.menu_item_ids].sort()).toEqual([m1, m2].sort());

    const fetched = await t.http().get(`/v1/venue/lots/${lot.id}`).set(...bearer()).expect(200);
    expect(fetched.body).toMatchObject({ is_surprise: true, surprise_hint: 'Випічка', estimated_value_minor: 10000 });

    const published = await t.http().post(`/v1/venue/lots/${lot.id}/publish`).set(...bearer()).expect(200);
    expect(published.body).toMatchObject({ status: 'active', is_surprise: true, surprise_hint: 'Випічка' });

    const feed = await t.http().get('/v1/lots/feed').set('X-API-Key', apiKey).expect(200);
    const items = (feed.body as { items: Record<string, unknown>[] }).items;
    const inFeed = items.find((item) => item.id === lot.id);
    expect(inFeed).toMatchObject({
      name: 'Сюрприз · Випічка',
      is_surprise: true,
      estimated_value_minor: 10000,
      surprise_hint: 'Випічка',
      base_price_minor: 5000,
      allergens: ['gluten', 'milk', 'eggs'],
      category: null,
    });
    expect(JSON.stringify(feed.body)).not.toContain('menu_item_ids');
    expect(JSON.stringify(feed.body)).not.toContain(m1);

    const detail = await t.http().get(`/v1/lots/${lot.id}`).set('X-API-Key', apiKey).expect(200);
    expect(detail.body).toMatchObject({ is_surprise: true, surprise_hint: 'Випічка' });
    expect(detail.body).not.toHaveProperty('menu_item_ids');
  });

  it('marks plain lots as not a surprise for staff and in the feed (TC-10.4)', async () => {
    const created = await t
      .http()
      .post('/v1/venue/lots')
      .set(...bearer())
      .send({ name: 'Круасан', base_price_minor: 4500, quantity: 2, pickup_from: inHours(1), pickup_to: inHours(3) })
      .expect(201);
    expect(created.body).toMatchObject({
      is_surprise: false,
      estimated_value_minor: null,
      surprise_hint: null,
      menu_item_ids: [],
      estimated_value_manual: false,
      price_manual: false,
    });
    const id = (created.body as { id: string }).id;
    await t.http().post(`/v1/venue/lots/${id}/publish`).set(...bearer()).expect(200);
    const feed = await t.http().get('/v1/lots/feed').set('X-API-Key', apiKey).expect(200);
    expect((feed.body as { items: Record<string, unknown>[] }).items[0]).toMatchObject({
      is_surprise: false,
      estimated_value_minor: null,
      surprise_hint: null,
    });
  });

  it('answers 404 for a menu item of another venue and writes nothing (TC-9.7, TC-2.6)', async () => {
    await t
      .http()
      .post('/v1/venue/lots')
      .set(...bearer())
      .send(surprise({ menu_item_ids: [m1, foreignItem] }))
      .expect(404);
    expect(await count('lots')).toBe(0);
    expect(await count('lot_surprise_items')).toBe(0);
  });

  it('rejects a surprise that is also a bundle (TC-8.1, TC-8.2)', async () => {
    await t
      .http()
      .post('/v1/venue/lots')
      .set(...bearer())
      .send(surprise({ bundle_items: [{ name: 'Кава', quantity: 1 }, { name: 'Круасан', quantity: 1 }] }))
      .expect(400);
    expect(await count('lots')).toBe(0);
  });

  it('shows surprises in the staff list with the surprise fields (TC-7.2)', async () => {
    await t.http().post('/v1/venue/lots').set(...bearer()).send(surprise()).expect(201);
    const list = await t.http().get('/v1/venue/lots').set(...bearer()).expect(200);
    expect((list.body as { items: SurpriseBody[] }).items[0]).toMatchObject({ is_surprise: true, surprise_hint: 'Випічка' });
  });

  describe('POST /v1/venue/lots/surprise-quote (TC-3.x)', () => {
    it('suggests the value, price, discount and allergens without writing anything (TC-3.2, TC-3.3)', async () => {
      const empty = await menuItem(venueId, 'Еклер', 3000, []);
      const quote = await t
        .http()
        .post('/v1/venue/lots/surprise-quote')
        .set(...bearer())
        .send({ menu_item_ids: [m1, m2] })
        .expect(200);
      expect(quote.body).toEqual({
        estimated_value_minor: 10000,
        suggested_price_minor: 5000,
        discount_percent: 50,
        allergens: ['gluten', 'milk', 'eggs'],
        menu_items_without_allergens: [],
      });
      const withEmpty = await t
        .http()
        .post('/v1/venue/lots/surprise-quote')
        .set(...bearer())
        .send({ menu_item_ids: [m1, empty] })
        .expect(200);
      expect(withEmpty.body).toMatchObject({ estimated_value_minor: 9000, suggested_price_minor: 4500, menu_items_without_allergens: [empty] });
      expect(await count('lots')).toBe(0);
    });

    it('starts from the venue discount setting, not the per-item POS discount (TC-3.13, FR-4.5)', async () => {
      await t.pool.query('UPDATE venues SET lot_discount_percent = 30 WHERE id = $1', [venueId]);
      await t.pool.query('UPDATE menu_items SET discount_percent = 80 WHERE id = $1', [m1]);
      const quote = await t.http().post('/v1/venue/lots/surprise-quote').set(...bearer()).send({ menu_item_ids: [m1, m2] }).expect(200);
      expect(quote.body).toMatchObject({ estimated_value_minor: 10000, suggested_price_minor: 7000, discount_percent: 30 });
      const created = await t.http().post('/v1/venue/lots').set(...bearer()).send(surprise()).expect(201);
      expect(created.body).toMatchObject({ estimated_value_minor: 10000, base_price_minor: 7000, price_manual: false });
    });

    it('answers 404 for a menu item of another venue, 400 for an empty list, 401 without a token (TC-3.6, TC-9.1, TC-9.2)', async () => {
      await t.http().post('/v1/venue/lots/surprise-quote').set(...bearer()).send({ menu_item_ids: [foreignItem] }).expect(404);
      await t.http().post('/v1/venue/lots/surprise-quote').set(...bearer()).send({ menu_item_ids: [] }).expect(400);
      await t.http().post('/v1/venue/lots/surprise-quote').send({ menu_item_ids: [m1] }).expect(401);
    });
  });

  describe('«не в збиток» for a pack (PRD 4.12, Maria 2026-12-23)', () => {
    async function adminToken(): Promise<string> {
      await t.createStaff({ venueId, login: 'admin.iryna', role: 'admin' });
      return (await t.login('admin.iryna')).access_token;
    }

    beforeEach(async () => {
      await t.pool.query('UPDATE venues SET min_markup_percent = 10 WHERE id = $1', [venueId]);
      await t.pool.query('UPDATE menu_items SET cost_price_minor = 4000 WHERE id = $1', [m1]);
      await t.pool.query('UPDATE menu_items SET cost_price_minor = 3000 WHERE id = $1', [m2]);
    });

    it('lifts the suggestion to the sum of the cost floors; only the admin sees the floor', async () => {
      const admin = await adminToken();
      const forAdmin = await t.http().post('/v1/venue/lots/surprise-quote').set('Authorization', `Bearer ${admin}`).send({ menu_item_ids: [m1, m2] }).expect(200);
      expect(forAdmin.body).toMatchObject({ estimated_value_minor: 10000, suggested_price_minor: 7700, price_floor_minor: 7700 });
      const forCashier = await t.http().post('/v1/venue/lots/surprise-quote').set(...bearer()).send({ menu_item_ids: [m1, m2] }).expect(200);
      expect(forCashier.body).toMatchObject({ suggested_price_minor: 7700 });
      expect(forCashier.body).not.toHaveProperty('price_floor_minor');
      const created = await t.http().post('/v1/venue/lots').set(...bearer()).send(surprise()).expect(201);
      expect(created.body).toMatchObject({ base_price_minor: 7700, below_cost: false, price_manual: false });
    });

    it('keeps a manual price below the floor and marks it below cost', async () => {
      const created = await t.http().post('/v1/venue/lots').set(...bearer()).send(surprise({ base_price_minor: 6000 })).expect(201);
      const id = (created.body as SurpriseBody).id;
      expect(created.body).toMatchObject({ base_price_minor: 6000, below_cost: true });
      expect(created.body).not.toHaveProperty('price_floor_minor');
      const admin = await adminToken();
      const seen = await t.http().get(`/v1/venue/lots/${id}`).set('Authorization', `Bearer ${admin}`).expect(200);
      expect(seen.body).toMatchObject({ below_cost: true, price_floor_minor: 7700 });
    });

    it('suggests nothing when the floor reaches the value; no costs means no floor', async () => {
      await t.pool.query('UPDATE menu_items SET cost_price_minor = 9500 WHERE id = $1', [m1]);
      const high = await t.http().post('/v1/venue/lots/surprise-quote').set(...bearer()).send({ menu_item_ids: [m1, m2] }).expect(200);
      expect(high.body).toMatchObject({ suggested_price_minor: null });
      await t.pool.query('UPDATE menu_items SET cost_price_minor = NULL WHERE venue_id = $1', [venueId]);
      const created = await t.http().post('/v1/venue/lots').set(...bearer()).send(surprise()).expect(201);
      expect(created.body).toMatchObject({ base_price_minor: 5000, below_cost: false });
    });
  });

  describe('POS menu sync (TC-15.14, architecture §6)', () => {
    it('updates and releases POS items in place: the surprise keeps its items', async () => {
      await t.pool.query(`UPDATE menu_items SET source = 'pos', external_id = 'poster-1' WHERE id = $1`, [m1]);
      const created = await t.http().post('/v1/venue/lots').set(...bearer()).send(surprise()).expect(201);
      const category = await t.pool.query<{ id: string }>('SELECT category_id AS id FROM menu_items WHERE id = $1', [m1]);
      const input = { externalId: 'poster-1', externalStockId: null, name: 'Круасан (каса)', categoryName: 'Випічка', basePriceMinor: 6500, costPriceMinor: 2000 };
      expect(await catalogRepository.upsertPosItem(t.pool, venueId, category.rows[0]?.id ?? '', input)).toBe('updated');
      expect(await catalogRepository.releaseGonePosItems(t.pool, venueId, [])).toBe(1);
      const lot = await t.http().get(`/v1/venue/lots/${(created.body as SurpriseBody).id}`).set(...bearer()).expect(200);
      expect((lot.body as SurpriseBody).menu_item_ids).toEqual([m1, m2]);
    });
  });

  describe('create rules (TC-2.x, TC-8.x)', () => {
    it('keeps typed values manual and suggests the rest from them (TC-2.4, TC-2.5)', async () => {
      const valueOnly = await t.http().post('/v1/venue/lots').set(...bearer()).send(surprise({ estimated_value_minor: 12000 })).expect(201);
      expect(valueOnly.body).toMatchObject({ estimated_value_minor: 12000, base_price_minor: 6000, estimated_value_manual: true, price_manual: false });
      const both = await t
        .http()
        .post('/v1/venue/lots')
        .set(...bearer())
        .send(surprise({ estimated_value_minor: 12000, base_price_minor: 7000 }))
        .expect(201);
      expect(both.body).toMatchObject({ base_price_minor: 7000, estimated_value_manual: true, price_manual: true });
    });

    it('takes a price from 1 hryvnia strictly below the value (TC-2.9, TC-2.10, TC-2.12)', async () => {
      await t.http().post('/v1/venue/lots').set(...bearer()).send(surprise({ base_price_minor: 10000 })).expect(400);
      await t.http().post('/v1/venue/lots').set(...bearer()).send(surprise({ base_price_minor: 99 })).expect(400);
      await t.http().post('/v1/venue/lots').set(...bearer()).send(surprise({ base_price_minor: 9999 })).expect(201);
    });

    it('rejects fields the server owns next to is_surprise (TC-2.13 – TC-2.16, TC-8.3)', async () => {
      for (const extra of [{ name: 'Мій сюрприз' }, { allergens: ['milk'] }, { menu_item_id: m1 }, { venue_id: otherVenueId }]) {
        await t.http().post('/v1/venue/lots').set(...bearer()).send(surprise(extra)).expect(400);
      }
      await t.http().post('/v1/venue/lots').set(...bearer()).send(surprise({ surprise_hint: '   ' })).expect(400);
      await t.http().post('/v1/venue/lots').set(...bearer()).send(surprise({ quantity: 0 })).expect(400);
      await t.http().post('/v1/venue/lots').set(...bearer()).send(surprise({ pickup_to: inHours(0.5) })).expect(400);
      expect(await count('lots')).toBe(0);
    });

    it('keeps plain lots as they were: surprise fields are unknown there, is_surprise false is fine (TC-8.10, R18)', async () => {
      const plain = { name: 'Круасан', base_price_minor: 4500, quantity: 2, pickup_from: inHours(1), pickup_to: inHours(3) };
      await t.http().post('/v1/venue/lots').set(...bearer()).send({ ...plain, surprise_hint: 'Випічка' }).expect(400);
      await t.http().post('/v1/venue/lots').set(...bearer()).send({ ...plain, menu_item_ids: [m1] }).expect(400);
      const ok = await t.http().post('/v1/venue/lots').set(...bearer()).send({ ...plain, is_surprise: false }).expect(201);
      expect(ok.body).toMatchObject({ is_surprise: false });
    });
  });
});
