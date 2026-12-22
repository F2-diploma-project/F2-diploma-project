import { randomUUID } from 'node:crypto';
import { createApiKey } from '../src/cli/api-key-setup';
import { deriveOrderSecrets } from '../src/orders/order-secrets';
import { jpegWithExif } from './support/image-fixtures';
import { createTestApp, TestApp } from './support/test-app';

interface Lot {
  id: string;
  photo_url: string | null;
  base_price_minor: number;
}

const HOUR = 60 * 60 * 1000;
const inHours = (hours: number): string => new Date(Date.now() + hours * HOUR).toISOString();
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

/** Every key and every UUID anywhere in a JSON value. */
function walk(value: unknown, keys: Set<string>, uuids: Set<string>): void {
  if (Array.isArray(value)) {
    for (const item of value) walk(item, keys, uuids);
  }
  else if (value !== null && typeof value === 'object') {
    for (const [key, inner] of Object.entries(value)) {
      keys.add(key);
      walk(inner, keys, uuids);
    }
  } else if (typeof value === 'string') for (const match of value.match(UUID) ?? []) uuids.add(match.toLowerCase());
}

/** The surprise contents never leave the venue: no `menu_item_ids`, no menu item id (Done when, Slice 6). */
function expectNoContents(body: unknown, itemIds: string[]): void {
  const keys = new Set<string>();
  const uuids = new Set<string>();
  walk(body, keys, uuids);
  expect(keys.has('menu_item_ids')).toBe(false);
  for (const id of itemIds) expect(uuids.has(id.toLowerCase())).toBe(false);
}

describe('Surprise lots for the B2C module, orders and pickup (Slice 6)', () => {
  let t: TestApp;
  let venueId: string;
  let token: string;
  let apiKey: string;
  let items: string[];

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
    token = (await t.login('cashier.olena')).access_token;
    apiKey = (await createApiKey(t.pool, 'b2c-module')).key;
    const category = await t.pool.query<{ id: string }>("INSERT INTO categories (venue_id, name) VALUES ($1, 'Випічка') RETURNING id", [venueId]);
    items = [];
    for (const [name, price] of [
      ['Круасан', 6000],
      ['Тістечко', 4000],
    ] as const) {
      const item = await t.pool.query<{ id: string }>(
        "INSERT INTO menu_items (venue_id, category_id, name, base_price_minor, allergens) VALUES ($1, $2, $3, $4, '{milk}') RETURNING id",
        [venueId, category.rows[0]?.id, name, price],
      );
      items.push(item.rows[0]?.id ?? '');
    }
  });

  const bearer = (): [string, string] => ['Authorization', `Bearer ${token}`];
  const withKey = (): [string, string] => ['X-API-Key', apiKey];

  async function surprise({ photo = true, publish = true } = {}): Promise<Lot> {
    const body = { is_surprise: true, surprise_hint: 'Випічка', menu_item_ids: items, quantity: 5, pickup_from: inHours(-1), pickup_to: inHours(3) };
    const lot = (await t.http().post('/v1/venue/lots').set(...bearer()).send(body).expect(201)).body as Lot;
    if (photo) {
      await t
        .http()
        .put(`/v1/venue/lots/${lot.id}/photo`)
        .set(...bearer())
        .attach('image', await jpegWithExif(800, 600), { filename: 'a.jpg', contentType: 'image/jpeg' })
        .expect(200);
    }
    if (publish) await t.http().post(`/v1/venue/lots/${lot.id}/publish`).set(...bearer()).expect(200);
    return lot;
  }

  const base = (): string => process.env.PUBLIC_BASE_URL ?? '';

  describe('feed and detail (TC-10.1, TC-10.5 – TC-10.8, TC-5.1)', () => {
    it('gives a public photo address under PUBLIC_BASE_URL and never the contents', async () => {
      const lot = await surprise();
      const feed = await t.http().get('/v1/lots/feed').set(...withKey()).expect(200);
      const inFeed = (feed.body as { items: Lot[] }).items.find((item) => item.id === lot.id);
      expect(inFeed?.photo_url).toMatch(new RegExp(`^${base()}/v1/media/lots/${lot.id}/[0-9a-f-]{36}\\.jpg$`));
      expect(inFeed?.photo_url).not.toContain('X-Amz-');
      expect(inFeed?.photo_url).not.toContain(process.env.S3_ENDPOINT ?? 'minio');
      expectNoContents(feed.body, items);

      const detail = await t.http().get(`/v1/lots/${lot.id}`).set(...withKey()).expect(200);
      expect((detail.body as Lot).photo_url).toBe(inFeed?.photo_url);
      expectNoContents(detail.body, items);
    });

    it('a surprise without a photo has photo_url null', async () => {
      const lot = await surprise({ photo: false });
      const detail = await t.http().get(`/v1/lots/${lot.id}`).set(...withKey()).expect(200);
      expect((detail.body as Lot).photo_url).toBeNull();
    });
  });

  describe('GET /v1/media/lots/{lotId}/{fileId}.jpg (TC-15.20 – TC-15.28)', () => {
    it('serves the photo of a published surprise without a token, as a JPEG that is not sniffed', async () => {
      const lot = await surprise();
      const url = ((await t.http().get(`/v1/lots/${lot.id}`).set(...withKey())).body as Lot).photo_url ?? '';
      const path = url.slice(base().length);
      const photo = await t.http().get(path).buffer(true).expect(200);
      expect(photo.headers['content-type']).toBe('image/jpeg');
      expect(photo.headers['x-content-type-options']).toBe('nosniff');
      expect(photo.headers['cache-control']).toContain('immutable');
    });

    it('answers 404 for a draft, an old file, a wrong id or a path that is not ours', async () => {
      const draft = await surprise({ publish: false });
      const key = (await t.pool.query<{ photo_key: string }>('SELECT photo_key FROM lots WHERE id = $1', [draft.id])).rows[0]?.photo_key ?? '';
      const fileId = /([0-9a-f-]{36})\.jpg$/.exec(key)?.[1] ?? '';
      await t.http().get(`/v1/media/lots/${draft.id}/${fileId}.jpg`).expect(404);

      const lot = await surprise();
      await t.http().get(`/v1/media/lots/${lot.id}/${randomUUID()}.jpg`).expect(404);
      await t.http().get(`/v1/media/lots/${randomUUID()}/${fileId}.jpg`).expect(404);
      await t.http().get(`/v1/media/lots/${lot.id}/..%2F..%2Fetc%2Fpasswd`).expect(404);
      await t.http().get(`/v1/media/lots/not-a-uuid/${fileId}.jpg`).expect(404);
    });
  });

  describe('staff orders and pickup (TC-11.1 – TC-11.8, R10)', () => {
    async function order(lotId: string): Promise<{ orderId: string; token: string; code: string }> {
      const orderId = randomUUID();
      const response = await t
        .http()
        .post('/v1/orders')
        .set(...withKey())
        .send({ order_id: orderId, lot_id: lotId, quantity: 1, unit_price_minor: 5000, currency: 'UAH', purchased_at: new Date().toISOString() })
        .expect(201);
      const secrets = deriveOrderSecrets(process.env.QR_TOKEN_SECRET ?? '', orderId);
      return { orderId, token: secrets.token, code: (response.body as { confirmation_code: string }).confirmation_code };
    }

    it('the pickup shows «Сюрприз» and the category only, with the staff photo address (PRD 4.13.2)', async () => {
      const lot = await surprise();
      const placed = await order(lot.id);
      const preview = await t.http().post('/v1/venue/redemptions/lookup').set(...bearer()).send({ token: placed.token }).expect(200);
      expect(preview.body).toMatchObject({
        lot_name: 'Сюрприз · Випічка',
        is_surprise: true,
        surprise_hint: 'Випічка',
      });
      expect((preview.body as Lot).photo_url).toMatch(new RegExp(`^/v1/venue/lots/${lot.id}/photo\\?v=`));
      expectNoContents(preview.body, items);

      const list = await t.http().get('/v1/venue/orders').set(...bearer()).expect(200);
      const listed = (list.body as { orders: Lot[] }).orders[0];
      expect(listed?.photo_url).toMatch(new RegExp(`^/v1/venue/lots/${lot.id}/photo\\?v=`));
      expectNoContents(list.body, items);
      const one = await t.http().get(`/v1/venue/orders/${placed.orderId}`).set(...bearer()).expect(200);
      expectNoContents(one.body, items);

      const redeemed = await t.http().post('/v1/venue/redemptions').set(...bearer()).send({ token: placed.token }).expect(200);
      expectNoContents(redeemed.body, items);
    });

    it('a plain lot at pickup is not a surprise', async () => {
      const plain = (
        await t
          .http()
          .post('/v1/venue/lots')
          .set(...bearer())
          .send({ name: 'Круасан', base_price_minor: 5000, quantity: 2, pickup_from: inHours(-1), pickup_to: inHours(3) })
          .expect(201)
      ).body as Lot;
      await t.http().post(`/v1/venue/lots/${plain.id}/publish`).set(...bearer()).expect(200);
      const placed = await order(plain.id);
      const preview = await t.http().post('/v1/venue/redemptions/lookup').set(...bearer()).send({ confirmation_code: placed.code }).expect(200);
      expect(preview.body).toMatchObject({ is_surprise: false, surprise_hint: null, photo_url: null });
    });
  });
});
