import { createApiKey, revokeApiKey } from '../src/cli/api-key-setup';
import { B2C_KEY_REQUESTS_PER_MINUTE } from '../src/throttling/app-throttler.guard';
import { createTestApp, TestApp } from './support/test-app';

interface FeedLotBody {
  id: string;
  venue: { id: string; name: string; address: string; location: { lat: number; lng: number } };
  name: string;
  description: string | null;
  category: string | null;
  base_price_minor: number;
  currency: string;
  quantity: number;
  pickup_from: string;
  pickup_to: string;
  allergens: string[];
  photo_url: string | null;
  is_bundle: boolean;
  bundle_items: { name: string; quantity: number }[];
  status: string;
  updated_at: string;
}

interface FeedPageBody {
  items: FeedLotBody[];
  next_cursor: string | null;
  server_time: string;
}

interface ErrorBody {
  code: string;
  details?: Record<string, unknown>;
}

const HOUR = 60 * 60 * 1000;

/** Lets the clock move on, so "changed after" is unambiguous. */
function pause(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 20));
}

function inHours(hours: number): string {
  return new Date(Date.now() + hours * HOUR).toISOString();
}

const FEED_LOT_KEYS = [
  'allergens',
  'base_price_minor',
  'bundle_items',
  'category',
  'currency',
  'description',
  'estimated_value_minor',
  'id',
  'is_bundle',
  'is_surprise',
  'name',
  'photo_url',
  'pickup_from',
  'pickup_to',
  'quantity',
  'status',
  'surprise_hint',
  'updated_at',
  'venue',
];

describe('B2C lots (feed for the marketplace)', () => {
  let t: TestApp;
  let venueId: string;
  let staffToken: string;
  let apiKey: string;

  beforeAll(async () => {
    t = await createTestApp();
  });

  afterAll(async () => {
    await t.close();
  });

  beforeEach(async () => {
    await t.reset();
    venueId = await t.createVenue({ name: 'Пекарня «Жито»' });
    await t.createStaff({ venueId, login: 'cashier.olena', role: 'cashier' });
    staffToken = (await t.login('cashier.olena')).access_token;
    apiKey = (await createApiKey(t.pool, 'b2c-module')).key;
  });

  const bearer = (): [string, string] => ['Authorization', `Bearer ${staffToken}`];
  const withKey = (key = apiKey): [string, string] => ['X-API-Key', key];

  async function draft(overrides: Record<string, unknown> = {}): Promise<string> {
    const response = await t
      .http()
      .post('/v1/venue/lots')
      .set(...bearer())
      .send({
        name: 'Круасан з маслом',
        base_price_minor: 4500,
        quantity: 5,
        pickup_from: inHours(1),
        pickup_to: inHours(3),
        allergens: ['gluten', 'milk'],
        ...overrides,
      })
      .expect(201);
    return (response.body as { id: string }).id;
  }

  async function active(overrides: Record<string, unknown> = {}): Promise<string> {
    const id = await draft(overrides);
    await t.http().post(`/v1/venue/lots/${id}/publish`).set(...bearer()).expect(200);
    return id;
  }

  async function feed(query = ''): Promise<FeedPageBody> {
    const response = await t.http().get(`/v1/lots/feed${query}`).set(...withKey()).expect(200);
    return response.body as FeedPageBody;
  }

  async function readAll(query: string): Promise<{ ids: string[]; serverTime: string }> {
    const ids: string[] = [];
    let page = await feed(query);
    ids.push(...page.items.map((lot) => lot.id));
    while (page.next_cursor !== null) {
      page = await feed(`?limit=2&cursor=${encodeURIComponent(page.next_cursor)}`);
      ids.push(...page.items.map((lot) => lot.id));
    }
    return { ids, serverTime: page.server_time };
  }

  describe('X-API-Key', () => {
    it('rejects a request without a key with 401 UNAUTHORIZED', async () => {
      const response = await t.http().get('/v1/lots/feed').expect(401);

      expect((response.body as ErrorBody).code).toBe('UNAUTHORIZED');
    });

    it('rejects an unknown key', async () => {
      await t.http().get('/v1/lots/feed').set(...withKey('b2b_not-a-real-key')).expect(401);
    });

    it('rejects a revoked key from the next request, without a restart', async () => {
      const second = await createApiKey(t.pool, 'b2c-module-next');
      await t.http().get('/v1/lots/feed').set(...withKey(second.key)).expect(200);

      await revokeApiKey(t.pool, second.id);

      await t.http().get('/v1/lots/feed').set(...withKey(second.key)).expect(401);
      await t.http().get('/v1/lots/feed').set(...withKey()).expect(200);
    });

    it('does not accept a staff token in place of the key', async () => {
      await t.http().get('/v1/lots/feed').set(...bearer()).expect(401);
    });

    it('does not open staff routes to the key', async () => {
      await t.http().get('/v1/venue/lots').set(...withKey()).expect(401);
    });

    it('stores only the SHA-256 of the key', async () => {
      const rows = await t.pool.query<{ key_hash: Buffer }>('SELECT key_hash FROM api_keys');

      expect(rows.rows.map((row) => row.key_hash.length)).toEqual([32]);
      expect(rows.rows.some((row) => row.key_hash.toString('utf8').includes(apiKey))).toBe(false);
    });
  });

  describe('GET /v1/lots/feed', () => {
    it('returns active lots of all venues with exactly the contract fields', async () => {
      const otherVenue = await t.createVenue({ name: 'Кав\'ярня «Зерно»' });
      await t.createStaff({ venueId: otherVenue, login: 'cashier.other', role: 'cashier' });
      const lotId = await active({ description: 'Свіжа випічка' });
      const otherToken = (await t.login('cashier.other')).access_token;
      const otherDraft = await t
        .http()
        .post('/v1/venue/lots')
        .set('Authorization', `Bearer ${otherToken}`)
        .send({ name: 'Кава', base_price_minor: 3000, quantity: 2, pickup_from: inHours(1), pickup_to: inHours(2) })
        .expect(201);
      await t
        .http()
        .post(`/v1/venue/lots/${(otherDraft.body as { id: string }).id}/publish`)
        .set('Authorization', `Bearer ${otherToken}`)
        .expect(200);

      const page = await feed();

      expect(page.items).toHaveLength(2);
      const lot = page.items.find((item) => item.id === lotId);
      expect(lot && Object.keys(lot).sort()).toEqual(FEED_LOT_KEYS);
      expect(lot).toMatchObject({
        venue: {
          id: venueId,
          name: 'Пекарня «Жито»',
          address: 'вул. Хрещатик, 1, Київ',
          location: { lat: 50.4501, lng: 30.5234 },
        },
        name: 'Круасан з маслом',
        description: 'Свіжа випічка',
        category: null,
        base_price_minor: 4500,
        currency: 'UAH',
        quantity: 5,
        allergens: ['gluten', 'milk'],
        photo_url: null,
        is_bundle: false,
        bundle_items: [],
        status: 'active',
      });
      expect(page.next_cursor).toBeNull();
    });

    it('does not expose source, below_cost, price_floor_minor, cost or discount (contract unchanged)', async () => {
      const lotId = await active();
      await t.pool.query(`UPDATE lots SET pos_import_date = CURRENT_DATE WHERE id = $1`, [lotId]);

      const page = await feed();
      const lot = page.items.find((item) => item.id === lotId);
      expect(lot && Object.keys(lot).sort()).toEqual(FEED_LOT_KEYS);
      for (const key of ['source', 'below_cost', 'price_floor_minor', 'cost_price_minor', 'discount_percent', 'pos_import_date']) {
        expect(lot).not.toHaveProperty(key);
      }
      const single = await t.http().get(`/v1/lots/${lotId}`).set(...withKey()).expect(200);
      expect(Object.keys(single.body as object).sort()).toEqual(FEED_LOT_KEYS);
    });

    it('takes the category from the menu item the lot was made from', async () => {
      await t.createStaff({ venueId, login: 'admin.maria', role: 'admin' });
      const admin: [string, string] = ['Authorization', `Bearer ${(await t.login('admin.maria')).access_token}`];
      const category = await t.http().post('/v1/venue/categories').set(...admin).send({ name: 'Випічка' }).expect(201);
      const item = await t
        .http()
        .post('/v1/venue/menu-items')
        .set(...admin)
        .send({ name: 'Круасан з маслом', category_id: (category.body as { id: string }).id, base_price_minor: 9000 })
        .expect(201);
      const linked = await active({ menu_item_id: (item.body as { id: string }).id });
      const unlinked = await active({ name: 'Багет' });

      const page = await feed();

      expect(page.items.find((lot) => lot.id === linked)?.category).toBe('Випічка');
      expect(page.items.find((lot) => lot.id === unlinked)?.category).toBeNull();
      const one = await t.http().get(`/v1/lots/${linked}`).set(...withKey()).expect(200);
      expect((one.body as { category: string | null }).category).toBe('Випічка');
    });

    it('never shows drafts', async () => {
      await draft();

      const page = await feed();

      expect(page.items).toEqual([]);
    });

    it('describes a smart bundle', async () => {
      await active({
        name: 'Круасан + кава',
        bundle_items: [
          { name: 'Круасан', quantity: 1 },
          { name: 'Американо', quantity: 1 },
        ],
      });

      const [lot] = (await feed()).items;

      expect(lot).toMatchObject({
        is_bundle: true,
        category: null,
        bundle_items: [
          { name: 'Круасан', quantity: 1 },
          { name: 'Американо', quantity: 1 },
        ],
      });
    });

    it('returns server_time 5 seconds behind the clock', async () => {
      const before = Date.now();

      const page = await feed();

      const lag = before - new Date(page.server_time).getTime();
      expect(lag).toBeGreaterThan(4000);
      expect(lag).toBeLessThan(7000);
    });

    it('with updated_since returns only later changes, including lots that left sale', async () => {
      const unchanged = await active({ name: 'Без змін' });
      const withdrawn = await active({ name: 'Знято' });
      const soldOut = await active({ name: 'Розпродано' });
      await pause();
      const since = new Date().toISOString();
      await pause();

      await t.http().post(`/v1/venue/lots/${withdrawn}/withdraw`).set(...bearer()).expect(200);
      const current = await t.http().get(`/v1/venue/lots/${soldOut}`).set(...bearer()).expect(200);
      await t
        .http()
        .patch(`/v1/venue/lots/${soldOut}`)
        .set(...bearer())
        .send({ version: (current.body as { version: number }).version, quantity: 0 })
        .expect(200);
      const newDraft = await draft({ name: 'Нова чернетка' });

      const page = await feed(`?updated_since=${encodeURIComponent(since)}`);

      const byId = new Map(page.items.map((lot) => [lot.id, lot.status]));
      expect(byId.get(withdrawn)).toBe('withdrawn');
      expect(byId.get(soldOut)).toBe('sold_out');
      expect(byId.has(unchanged)).toBe(false);
      expect(byId.has(newDraft)).toBe(false);
    });

    it('accepts updated_since with a time-zone offset', async () => {
      await active();

      const page = await feed(`?updated_since=${encodeURIComponent('2020-01-01T10:00:00+03:00')}`);

      expect(page.items).toHaveLength(1);
    });

    it('pages through the feed without gaps or repeats, oldest change first', async () => {
      const created: string[] = [];
      for (let i = 0; i < 5; i += 1) created.push(await active({ name: `Лот ${String(i)}` }));

      const first = await feed('?limit=2');
      const { ids } = await readAll('?limit=2');

      expect(first.items).toHaveLength(2);
      expect(first.next_cursor).not.toBeNull();
      expect(ids).toEqual(created);
    });

    it('keeps the first page server_time on every page of one pass', async () => {
      for (let i = 0; i < 3; i += 1) await active({ name: `Лот ${String(i)}` });

      const first = await feed('?limit=2');
      const second = await feed(`?limit=2&cursor=${encodeURIComponent(first.next_cursor ?? '')}`);

      expect(second.server_time).toBe(first.server_time);
      expect(second.next_cursor).toBeNull();
    });

    it('a polling cycle picks up a lot changed after the previous pass', async () => {
      await active({ name: 'Старий' });
      const { serverTime } = await readAll('');
      const fresh = await active({ name: 'Новий' });

      const next = await feed(`?updated_since=${encodeURIComponent(serverTime)}`);

      // The 5 s overlap may repeat the old lot; the new one must be there.
      expect(next.items.map((lot) => lot.id)).toContain(fresh);
    });

    it.each([
      ['a zero limit', '?limit=0'],
      ['a limit above 200', '?limit=201'],
      ['a non-numeric limit', '?limit=all'],
      ['updated_since that is not a date-time', '?updated_since=yesterday'],
      ['updated_since without a time zone', '?updated_since=2026-10-10T18:00:00'],
      ['a broken cursor', '?cursor=abc'],
      ['a cursor with a forged position', `?cursor=${Buffer.from('{"a":"x","i":"y","s":null,"t":"z"}').toString('base64url')}`],
    ])('rejects %s with 400 VALIDATION_ERROR', async (_label, query) => {
      const response = await t.http().get(`/v1/lots/feed${query}`).set(...withKey()).expect(400);

      expect((response.body as ErrorBody).code).toBe('VALIDATION_ERROR');
    });
  });

  describe('GET /v1/lots/{lotId}', () => {
    it('returns the current state of an active lot', async () => {
      const lotId = await active();

      const response = await t.http().get(`/v1/lots/${lotId}`).set(...withKey()).expect(200);

      const lot = response.body as FeedLotBody;
      expect(Object.keys(lot).sort()).toEqual(FEED_LOT_KEYS);
      expect(lot).toMatchObject({ id: lotId, status: 'active', quantity: 5 });
    });

    it('returns a withdrawn lot with its status', async () => {
      const lotId = await active();
      await t.http().post(`/v1/venue/lots/${lotId}/withdraw`).set(...bearer()).expect(200);

      const response = await t.http().get(`/v1/lots/${lotId}`).set(...withKey()).expect(200);

      expect((response.body as FeedLotBody).status).toBe('withdrawn');
    });

    it('answers 404 LOT_NOT_FOUND for a draft', async () => {
      const lotId = await draft();

      const response = await t.http().get(`/v1/lots/${lotId}`).set(...withKey()).expect(404);

      expect(response.body).toEqual({ code: 'LOT_NOT_FOUND', message: 'Lot not found.', details: { lot_id: lotId } });
    });

    it('answers 404 LOT_NOT_FOUND for an unknown lot', async () => {
      const response = await t
        .http()
        .get('/v1/lots/3f2b8c1e-9a4d-4e7b-b1c2-5d6e7f8a9b0c')
        .set(...withKey())
        .expect(404);

      expect((response.body as ErrorBody).code).toBe('LOT_NOT_FOUND');
    });

    it('answers 400 for a malformed id', async () => {
      const response = await t.http().get('/v1/lots/not-a-uuid').set(...withKey()).expect(400);

      expect((response.body as ErrorBody).code).toBe('VALIDATION_ERROR');
    });

    it('requires the key', async () => {
      const lotId = await active();

      await t.http().get(`/v1/lots/${lotId}`).expect(401);
    });
  });

  describe('rate limit', () => {
    it('gives a B2C key its own limit above the staff limit, then 429 with Retry-After', async () => {
      const key = await createApiKey(t.pool, 'b2c-module-limit');
      for (let i = 0; i < 101; i += 1) {
        await t.http().get('/v1/lots/feed?limit=1').set(...withKey(key.key)).expect(200);
      }
      // Jump to the edge of the window instead of sending 36 000 requests.
      await t.redis.set(`rl:k:${key.id}`, String(B2C_KEY_REQUESTS_PER_MINUTE), 'PX', 60_000);

      const response = await t.http().get('/v1/lots/feed?limit=1').set(...withKey(key.key)).expect(429);

      expect((response.body as ErrorBody).code).toBe('RATE_LIMITED');
      expect(response.headers['retry-after']).toBeDefined();
      await revokeApiKey(t.pool, key.id);
    });
  });
});
