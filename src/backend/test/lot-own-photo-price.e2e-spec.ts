import { createApiKey } from '../src/cli/api-key-setup';
import { jpegWithExif } from './support/image-fixtures';
import { createTestApp, TestApp } from './support/test-app';

interface Lot {
  id: string;
  version: number;
  status: string;
  base_price_minor: number;
  regular_price_minor?: number | null;
  photo_url: string | null;
}

const HOUR = 60 * 60 * 1000;
const inHours = (hours: number): string => new Date(Date.now() + hours * HOUR).toISOString();

/** A lot added by hand, outside the menu (after a failed recognition): its own photo and regular price (audit В1). */
describe('Lots outside the menu: own photo and regular price', () => {
  let t: TestApp;
  let venueId: string;
  let token: string;
  let apiKey: string;
  let menuItemId: string;
  let jpeg: Buffer;

  beforeAll(async () => {
    t = await createTestApp();
    jpeg = await jpegWithExif(1200, 800);
  });

  afterAll(async () => {
    await t.close();
  });

  beforeEach(async () => {
    await t.reset();
    venueId = await t.createVenue();
    await t.createStaff({ venueId, login: 'cashier.olena', role: 'cashier' });
    token = (await t.login('cashier.olena')).access_token;
    apiKey = (await createApiKey(t.pool, 'b2c-module')).key;
    const category = await t.pool.query<{ id: string }>("INSERT INTO categories (venue_id, name) VALUES ($1, 'Випічка') RETURNING id", [venueId]);
    const item = await t.pool.query<{ id: string }>(
      "INSERT INTO menu_items (venue_id, category_id, name, base_price_minor, allergens) VALUES ($1, $2, 'Круасан', 6000, '{gluten}') RETURNING id",
      [venueId, category.rows[0]?.id],
    );
    menuItemId = item.rows[0]?.id ?? '';
  });

  const bearer = (): [string, string] => ['Authorization', `Bearer ${token}`];
  const withKey = (): [string, string] => ['X-API-Key', apiKey];
  const body = (overrides: Record<string, unknown> = {}) => ({
    name: 'Круасан з мигдалем',
    base_price_minor: 4500,
    quantity: 3,
    pickup_from: inHours(1),
    pickup_to: inHours(3),
    ...overrides,
  });
  const create = async (overrides: Record<string, unknown> = {}): Promise<Lot> =>
    (await t.http().post('/v1/venue/lots').set(...bearer()).send(body(overrides)).expect(201)).body as Lot;
  const upload = (lotId: string) =>
    t.http().put(`/v1/venue/lots/${lotId}/photo`).set(...bearer()).attach('image', jpeg, { filename: 'a.jpg', contentType: 'image/jpeg' });
  const reference = async (lotId: string): Promise<number | null> =>
    (await t.pool.query<{ r: number | null }>('SELECT reference_price_minor AS r FROM lots WHERE id = $1', [lotId])).rows[0]?.r ?? null;

  it('keeps the regular price of a lot outside the menu; it is the base of the closing discount', async () => {
    const lot = await create({ regular_price_minor: 9500 });
    expect(lot.regular_price_minor).toBe(9500);
    expect(await reference(lot.id)).toBe(9500);
    const read = (await t.http().get(`/v1/venue/lots/${lot.id}`).set(...bearer()).expect(200)).body as Lot;
    expect(read.regular_price_minor).toBe(9500);
  });

  it('a lot outside the menu without a regular price still has none', async () => {
    const lot = await create();
    expect(lot.regular_price_minor).toBeNull();
    expect(await reference(lot.id)).toBe(4500);
  });

  it('refuses a regular price below the lot price, or on a lot from the menu (that one has the menu price)', async () => {
    await t.http().post('/v1/venue/lots').set(...bearer()).send(body({ regular_price_minor: 4000 })).expect(400);
    await t.http().post('/v1/venue/lots').set(...bearer()).send(body({ regular_price_minor: 9500, menu_item_id: menuItemId })).expect(400);
  });

  it('takes a photo for a lot outside the menu and shows it to staff and buyers, with the regular price', async () => {
    const lot = await create({ regular_price_minor: 9500 });
    const withPhoto = (await upload(lot.id).expect(200)).body as Lot;
    expect(withPhoto.photo_url).toMatch(new RegExp(`^/v1/venue/lots/${lot.id}/photo\\?v=[0-9a-f-]{36}$`));
    await t.http().get(withPhoto.photo_url ?? '').set(...bearer()).expect(200);
    await t.http().post(`/v1/venue/lots/${lot.id}/publish`).set(...bearer()).expect(200);

    const feed = await t.http().get('/v1/lots/feed').set(...withKey()).expect(200);
    const inFeed = (feed.body as { items: Lot[] }).items.find((item) => item.id === lot.id);
    const base = process.env.PUBLIC_BASE_URL ?? '';
    expect(inFeed?.photo_url).toMatch(new RegExp(`^${base}/v1/media/lots/${lot.id}/[0-9a-f-]{36}\\.jpg$`));
    expect(inFeed?.regular_price_minor).toBe(9500);
    const media = (inFeed?.photo_url ?? '').slice(base.length);
    await t.http().get(media).expect(200);
  });

  it('a lot from the menu keeps the menu photo: its own photo is refused', async () => {
    const lot = await create({ menu_item_id: menuItemId });
    await upload(lot.id).expect(409);
  });
});
