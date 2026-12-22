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
});
