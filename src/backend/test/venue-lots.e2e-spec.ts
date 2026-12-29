import { randomUUID } from 'node:crypto';
import { createApiKey } from '../src/cli/api-key-setup';
import { createTestApp, TestApp } from './support/test-app';

interface VenueLotBody {
  id: string;
  menu_item_id: string | null;
  name: string;
  description: string | null;
  base_price_minor: number;
  currency: string;
  quantity: number;
  pickup_from: string;
  pickup_to: string;
  allergens: string[];
  is_bundle: boolean;
  bundle_items: { name: string; quantity: number }[];
  status: string;
  source?: string;
  below_cost?: boolean;
  price_floor_minor?: number | null;
  version: number;
  published_at: string | null;
  created_at: string;
  updated_at: string;
}

interface PageBody {
  items: VenueLotBody[];
  next_cursor: string | null;
}

interface ErrorBody {
  code: string;
  message: string;
  details?: Record<string, unknown>;
}

const HOUR = 60 * 60 * 1000;

function inHours(hours: number): string {
  return new Date(Date.now() + hours * HOUR).toISOString();
}

function croissants(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    name: 'Круасан з маслом',
    base_price_minor: 4500,
    quantity: 5,
    pickup_from: inHours(1),
    pickup_to: inHours(3),
    allergens: ['gluten', 'milk', 'eggs'],
    ...overrides,
  };
}

const VENUE_LOT_KEYS = [
  'allergens',
  'base_price_minor',
  'below_cost',
  'bundle_items',
  'closing_discount',
  'closing_discount_percent',
  'created_at',
  'currency',
  'description',
  'estimated_value_manual',
  'estimated_value_minor',
  'id',
  'is_bundle',
  'is_surprise',
  'menu_item_id',
  'menu_item_ids',
  'name',
  'next_price_at',
  'next_price_minor',
  'photo_url',
  'pickup_from',
  'pickup_to',
  'price_manual',
  'published_at',
  'quantity',
  'regular_price_minor',
  'source',
  'status',
  'surprise_hint',
  'updated_at',
  'version',
];

describe('Venue lots', () => {
  let t: TestApp;
  let venueId: string;
  let cashierId: string;
  let cashierToken: string;
  let adminToken: string;

  beforeAll(async () => {
    t = await createTestApp();
  });

  afterAll(async () => {
    await t.close();
  });

  beforeEach(async () => {
    await t.reset();
    venueId = await t.createVenue();
    cashierId = await t.createStaff({ venueId, login: 'cashier.olena', role: 'cashier' });
    await t.createStaff({ venueId, login: 'admin.maria', role: 'admin' });
    cashierToken = (await t.login('cashier.olena')).access_token;
    adminToken = (await t.login('admin.maria')).access_token;
  });

  const bearer = (token: string): [string, string] => ['Authorization', `Bearer ${token}`];

  async function createLot(body: Record<string, unknown> = croissants(), token = cashierToken): Promise<VenueLotBody> {
    const response = await t.http().post('/v1/venue/lots').set(...bearer(token)).send(body).expect(201);
    return response.body as VenueLotBody;
  }

  async function publish(lotId: string, token = cashierToken): Promise<VenueLotBody> {
    const response = await t.http().post(`/v1/venue/lots/${lotId}/publish`).set(...bearer(token)).expect(200);
    return response.body as VenueLotBody;
  }

  describe('POST /v1/venue/lots', () => {
    it('creates a draft lot with exactly the contract fields', async () => {
      const body = croissants({ description: 'Свіжа випічка сьогоднішнього дня.' });

      const lot = await createLot(body);

      expect(Object.keys(lot).sort()).toEqual(VENUE_LOT_KEYS);
      expect(lot).toMatchObject({
        menu_item_id: null,
        name: 'Круасан з маслом',
        description: 'Свіжа випічка сьогоднішнього дня.',
        base_price_minor: 4500,
        currency: 'UAH',
        quantity: 5,
        allergens: ['gluten', 'milk', 'eggs'],
        is_bundle: false,
        bundle_items: [],
        status: 'draft',
        version: 1,
        published_at: null,
      });
      expect(new Date(lot.pickup_from).getTime()).toBe(new Date(body.pickup_from as string).getTime());
      expect(new Date(lot.pickup_to).getTime()).toBe(new Date(body.pickup_to as string).getTime());
    });

    it('defaults allergens to an empty list and description to null', async () => {
      const lot = await createLot({
        name: 'Йогурт',
        base_price_minor: 3800,
        quantity: 12,
        pickup_from: inHours(1),
        pickup_to: inHours(2),
      });

      expect(lot.allergens).toEqual([]);
      expect(lot.description).toBeNull();
    });

    it('creates a smart bundle from bundle_items', async () => {
      const lot = await createLot(
        croissants({
          name: 'Круасан + кава',
          base_price_minor: 8000,
          bundle_items: [
            { name: 'Круасан', quantity: 1 },
            { name: 'Американо', quantity: 1 },
          ],
        }),
      );

      expect(lot.is_bundle).toBe(true);
      expect(lot.bundle_items).toEqual([
        { name: 'Круасан', quantity: 1 },
        { name: 'Американо', quantity: 1 },
      ]);
    });

    it('is available to the admin role too', async () => {
      const lot = await createLot(croissants(), adminToken);

      expect(lot.status).toBe('draft');
    });

    it('records the creation in the status history', async () => {
      const lot = await createLot();

      const history = await t.pool.query<{ from_status: string | null; to_status: string; changed_by: string }>(
        'SELECT from_status, to_status, changed_by FROM lot_status_history WHERE lot_id = $1',
        [lot.id],
      );
      expect(history.rows).toEqual([{ from_status: null, to_status: 'draft', changed_by: cashierId }]);
    });

    it.each([
      ['a missing name', { name: undefined }],
      ['an empty name', { name: '' }],
      ['a name over 200 characters', { name: 'х'.repeat(201) }],
      ['a description over 1000 characters', { description: 'х'.repeat(1001) }],
      ['a zero price', { base_price_minor: 0 }],
      ['a price above 10 000 000', { base_price_minor: 10_000_001 }],
      ['a fractional price', { base_price_minor: 45.5 }],
      ['a price sent as a string', { base_price_minor: '4500' }],
      ['a zero quantity', { quantity: 0 }],
      ['a quantity above 100 000', { quantity: 100_001 }],
      ['pickup_to before pickup_from', { pickup_from: inHours(3), pickup_to: inHours(1) }],
      ['pickup_to equal to pickup_from', { pickup_from: '2030-01-01T10:00:00Z', pickup_to: '2030-01-01T10:00:00Z' }],
      ['a time without a time zone', { pickup_from: '2030-01-01T10:00:00' }],
      ['a time that is not a date', { pickup_to: 'tomorrow' }],
      ['more than 20 allergens', { allergens: Array.from({ length: 21 }, (_, i) => `a${String(i)}`) }],
      ['an empty allergen', { allergens: [''] }],
      ['an allergen over 50 characters', { allergens: ['х'.repeat(51)] }],
      ['a bundle with one item', { bundle_items: [{ name: 'Круасан', quantity: 1 }] }],
      [
        'a bundle with four items',
        { bundle_items: ['a', 'b', 'c', 'd'].map((name) => ({ name, quantity: 1 })) },
      ],
      ['a bundle item with zero quantity', { bundle_items: [{ name: 'a', quantity: 0 }, { name: 'b', quantity: 1 }] }],
      ['a bundle item without a name', { bundle_items: [{ quantity: 1 }, { name: 'b', quantity: 1 }] }],
      ['a malformed menu_item_id', { menu_item_id: 'not-a-uuid' }],
      ['an unknown field', { status: 'active' }],
    ])('rejects %s with 400 VALIDATION_ERROR', async (_label, overrides) => {
      const response = await t
        .http()
        .post('/v1/venue/lots')
        .set(...bearer(cashierToken))
        .send(croissants(overrides))
        .expect(400);

      expect((response.body as ErrorBody).code).toBe('VALIDATION_ERROR');
    });

    it('answers 404 for a menu item that does not exist in the venue', async () => {
      const response = await t
        .http()
        .post('/v1/venue/lots')
        .set(...bearer(cashierToken))
        .send(croissants({ menu_item_id: '0b1c2d3e-4f5a-4b6c-8d7e-9f0a1b2c3d4e' }))
        .expect(404);

      expect((response.body as ErrorBody).code).toBe('NOT_FOUND');
    });

    it('requires a token', async () => {
      await t.http().post('/v1/venue/lots').send(croissants()).expect(401);
    });
  });

  describe('lots made from a menu item', () => {
    /** A menu item of the venue at 9 500 kopiykas (made by the admin through the API). */
    async function menuItem(token = adminToken): Promise<string> {
      const category = await t.http().post('/v1/venue/categories').set(...bearer(token)).send({ name: 'Випічка' }).expect(201);
      const item = await t
        .http()
        .post('/v1/venue/menu-items')
        .set(...bearer(token))
        .send({ name: 'Круасан з мигдалем', category_id: (category.body as { id: string }).id, base_price_minor: 9500 })
        .expect(201);
      return (item.body as { id: string }).id;
    }

    it('links the lot to a menu item of the venue', async () => {
      const menuItemId = await menuItem();

      const lot = await createLot(croissants({ menu_item_id: menuItemId, base_price_minor: 6500 }));

      expect(lot.menu_item_id).toBe(menuItemId);
    });

    it('gives the menu price as the regular price; a lot outside the menu has none', async () => {
      const menuItemId = await menuItem();

      const fromMenu = await createLot(croissants({ menu_item_id: menuItemId, base_price_minor: 6500 }));
      const own = await createLot(croissants());

      expect(fromMenu).toMatchObject({ regular_price_minor: 9500, photo_url: null });
      expect(own).toMatchObject({ regular_price_minor: null, photo_url: null });
    });

    it('accepts a lot price equal to the menu price', async () => {
      const menuItemId = await menuItem();

      const lot = await createLot(croissants({ menu_item_id: menuItemId, base_price_minor: 9500 }));

      expect(lot.base_price_minor).toBe(9500);
    });

    it('rejects a lot price above the menu price', async () => {
      const menuItemId = await menuItem();

      const response = await t
        .http()
        .post('/v1/venue/lots')
        .set(...bearer(cashierToken))
        .send(croissants({ menu_item_id: menuItemId, base_price_minor: 9501 }))
        .expect(400);

      expect(response.body as ErrorBody).toMatchObject({
        code: 'VALIDATION_ERROR',
        details: { fields: [{ field: 'base_price_minor' }] },
      });
    });

    it('answers 404 for a menu item of another venue', async () => {
      const otherVenue = await t.createVenue();
      await t.createStaff({ venueId: otherVenue, login: 'admin.other', role: 'admin' });
      const foreignItem = await menuItem((await t.login('admin.other')).access_token);

      await t
        .http()
        .post('/v1/venue/lots')
        .set(...bearer(cashierToken))
        .send(croissants({ menu_item_id: foreignItem }))
        .expect(404);
    });

    it('rejects raising the price of a linked lot above the menu price', async () => {
      const menuItemId = await menuItem();
      const lot = await createLot(croissants({ menu_item_id: menuItemId, base_price_minor: 6500 }));

      await t
        .http()
        .patch(`/v1/venue/lots/${lot.id}`)
        .set(...bearer(cashierToken))
        .send({ version: lot.version, base_price_minor: 9600 })
        .expect(400);
      const ok = await t
        .http()
        .patch(`/v1/venue/lots/${lot.id}`)
        .set(...bearer(cashierToken))
        .send({ version: lot.version, base_price_minor: 9000 })
        .expect(200);
      expect((ok.body as VenueLotBody).base_price_minor).toBe(9000);
    });

    it('keeps the lot when its menu item is deleted, without the link', async () => {
      const menuItemId = await menuItem();
      const lot = await createLot(croissants({ menu_item_id: menuItemId, base_price_minor: 6500 }));
      await t.http().delete(`/v1/venue/menu-items/${menuItemId}`).set(...bearer(adminToken)).expect(204);

      const after = await t.http().get(`/v1/venue/lots/${lot.id}`).set(...bearer(cashierToken)).expect(200);

      expect(after.body as VenueLotBody).toMatchObject({ menu_item_id: null, base_price_minor: 6500 });
    });
  });

  describe('GET /v1/venue/lots/{lotId}', () => {
    it('returns the lot', async () => {
      const lot = await createLot();

      const response = await t.http().get(`/v1/venue/lots/${lot.id}`).set(...bearer(adminToken)).expect(200);

      // The cashier created it; the admin also sees the cost floor (PRD 4.13).
      expect(response.body).toEqual({ ...lot, price_floor_minor: null });
    });

    it('answers 404 for a lot of another venue', async () => {
      const otherVenue = await t.createVenue({ name: 'Кав\'ярня «Зерно»' });
      await t.createStaff({ venueId: otherVenue, login: 'cashier.other', role: 'cashier' });
      const otherToken = (await t.login('cashier.other')).access_token;
      const foreign = await createLot(croissants(), otherToken);

      const response = await t.http().get(`/v1/venue/lots/${foreign.id}`).set(...bearer(cashierToken)).expect(404);

      expect((response.body as ErrorBody).code).toBe('NOT_FOUND');
    });

    it('answers 400 for a malformed id', async () => {
      const response = await t.http().get('/v1/venue/lots/abc').set(...bearer(cashierToken)).expect(400);

      expect((response.body as ErrorBody).code).toBe('VALIDATION_ERROR');
    });
  });

  describe('GET /v1/venue/lots', () => {
    it('lists the venue lots, drafts included, newest change first', async () => {
      const first = await createLot(croissants({ name: 'Перший' }));
      const second = await createLot(croissants({ name: 'Другий' }));
      await publish(first.id);
      const otherVenue = await t.createVenue({ name: 'Кав\'ярня «Зерно»' });
      await t.createStaff({ venueId: otherVenue, login: 'cashier.other', role: 'cashier' });
      await createLot(croissants({ name: 'Чужий' }), (await t.login('cashier.other')).access_token);

      const response = await t.http().get('/v1/venue/lots').set(...bearer(cashierToken)).expect(200);

      const page = response.body as PageBody;
      expect(page.items.map((lot) => lot.id)).toEqual([first.id, second.id]);
      expect(page.next_cursor).toBeNull();
    });

    it('filters by status', async () => {
      const published = await createLot(croissants({ name: 'Активний' }));
      await createLot(croissants({ name: 'Чернетка' }));
      await publish(published.id);

      const active = await t.http().get('/v1/venue/lots?status=active').set(...bearer(cashierToken)).expect(200);
      const drafts = await t.http().get('/v1/venue/lots?status=draft').set(...bearer(cashierToken)).expect(200);

      expect((active.body as PageBody).items.map((lot) => lot.name)).toEqual(['Активний']);
      expect((drafts.body as PageBody).items.map((lot) => lot.name)).toEqual(['Чернетка']);
    });

    it('pages with an opaque cursor without gaps or repeats', async () => {
      const created: string[] = [];
      for (let i = 0; i < 5; i += 1) created.push((await createLot(croissants({ name: `Лот ${String(i)}` }))).id);

      const seen: string[] = [];
      let cursor: string | null = null;
      let pages = 0;
      do {
        const query: string = cursor === null ? '?limit=2' : `?limit=2&cursor=${encodeURIComponent(cursor)}`;
        const response = await t.http().get(`/v1/venue/lots${query}`).set(...bearer(cashierToken)).expect(200);
        const page = response.body as PageBody;
        expect(page.items.length).toBeLessThanOrEqual(2);
        seen.push(...page.items.map((lot) => lot.id));
        cursor = page.next_cursor;
        pages += 1;
      } while (cursor !== null);

      expect(pages).toBe(3);
      expect(seen).toEqual([...created].reverse());
    });

    it.each([
      ['an unknown status', '?status=deleted'],
      ['a zero limit', '?limit=0'],
      ['a limit above 100', '?limit=101'],
      ['a non-numeric limit', '?limit=ten'],
      ['a broken cursor', '?cursor=not-a-cursor'],
    ])('rejects %s with 400', async (_label, query) => {
      const response = await t.http().get(`/v1/venue/lots${query}`).set(...bearer(cashierToken)).expect(400);

      expect((response.body as ErrorBody).code).toBe('VALIDATION_ERROR');
    });
  });

  describe('PATCH /v1/venue/lots/{lotId}', () => {
    it('updates the fields and increments the version', async () => {
      const lot = await createLot();

      const response = await t
        .http()
        .patch(`/v1/venue/lots/${lot.id}`)
        .set(...bearer(cashierToken))
        .send({ version: 1, base_price_minor: 3000, quantity: 3, description: 'Зі знижкою', allergens: ['gluten'] })
        .expect(200);

      const updated = response.body as VenueLotBody;
      expect(updated).toMatchObject({
        base_price_minor: 3000,
        quantity: 3,
        description: 'Зі знижкою',
        allergens: ['gluten'],
        version: 2,
        status: 'draft',
      });
      expect(new Date(updated.updated_at).getTime()).toBeGreaterThan(new Date(lot.updated_at).getTime());
    });

    it('clears the description with null', async () => {
      const lot = await createLot(croissants({ description: 'Опис' }));

      const response = await t
        .http()
        .patch(`/v1/venue/lots/${lot.id}`)
        .set(...bearer(cashierToken))
        .send({ version: 1, description: null })
        .expect(200);

      expect((response.body as VenueLotBody).description).toBeNull();
    });

    it('answers 409 VERSION_CONFLICT for a stale version and keeps the lot unchanged', async () => {
      const lot = await createLot();
      await t
        .http()
        .patch(`/v1/venue/lots/${lot.id}`)
        .set(...bearer(adminToken))
        .send({ version: 1, quantity: 4 })
        .expect(200);

      const response = await t
        .http()
        .patch(`/v1/venue/lots/${lot.id}`)
        .set(...bearer(cashierToken))
        .send({ version: 1, quantity: 2 })
        .expect(409);

      expect(response.body).toEqual({
        code: 'VERSION_CONFLICT',
        message: 'Lot was modified by another request.',
        details: { expected: 1, actual: 2 },
      });
      const current = await t.http().get(`/v1/venue/lots/${lot.id}`).set(...bearer(cashierToken)).expect(200);
      expect((current.body as VenueLotBody).quantity).toBe(4);
    });

    it('lets only one of two concurrent changes with the same version win', async () => {
      const lot = await createLot();

      const results = await Promise.all(
        [2, 3].map((quantity) =>
          t.http().patch(`/v1/venue/lots/${lot.id}`).set(...bearer(cashierToken)).send({ version: 1, quantity }),
        ),
      );

      expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    });

    it('allows changes to an active lot', async () => {
      const lot = await createLot();
      const published = await publish(lot.id);

      const response = await t
        .http()
        .patch(`/v1/venue/lots/${lot.id}`)
        .set(...bearer(cashierToken))
        .send({ version: published.version, base_price_minor: 4000 })
        .expect(200);

      expect((response.body as VenueLotBody).status).toBe('active');
    });

    it('marks an active lot sold out when its quantity becomes 0', async () => {
      const lot = await createLot();
      const published = await publish(lot.id);

      const response = await t
        .http()
        .patch(`/v1/venue/lots/${lot.id}`)
        .set(...bearer(cashierToken))
        .send({ version: published.version, quantity: 0 })
        .expect(200);

      expect(response.body).toMatchObject({ status: 'sold_out', quantity: 0 });
      const history = await t.pool.query<{ to_status: string; changed_by: string }>(
        `SELECT to_status, changed_by FROM lot_status_history WHERE lot_id = $1 AND from_status = 'active'`,
        [lot.id],
      );
      expect(history.rows).toEqual([{ to_status: 'sold_out', changed_by: cashierId }]);
    });

    it('answers 409 INVALID_STATE_TRANSITION for a withdrawn lot', async () => {
      const lot = await createLot();
      await publish(lot.id);
      const withdrawn = (
        await t.http().post(`/v1/venue/lots/${lot.id}/withdraw`).set(...bearer(cashierToken)).expect(200)
      ).body as VenueLotBody;

      const response = await t
        .http()
        .patch(`/v1/venue/lots/${lot.id}`)
        .set(...bearer(cashierToken))
        .send({ version: withdrawn.version, quantity: 2 })
        .expect(409);

      expect(response.body).toEqual({
        code: 'INVALID_STATE_TRANSITION',
        message: 'Lot in status withdrawn cannot be modified.',
        details: { current: 'withdrawn' },
      });
    });

    it('rejects a pickup window that would end before it starts', async () => {
      const lot = await createLot();

      const response = await t
        .http()
        .patch(`/v1/venue/lots/${lot.id}`)
        .set(...bearer(cashierToken))
        .send({ version: 1, pickup_to: inHours(0.5) })
        .expect(400);

      expect((response.body as ErrorBody).code).toBe('VALIDATION_ERROR');
    });

    it.each([
      ['a missing version', { quantity: 2 }],
      ['no field to change', { version: 1 }],
      ['a null name', { version: 1, name: null }],
      ['a null price', { version: 1, base_price_minor: null }],
      ['a negative quantity', { version: 1, quantity: -1 }],
      ['menu_item_id (cannot be changed)', { version: 1, menu_item_id: null }],
      ['bundle_items (cannot be changed)', { version: 1, bundle_items: [] }],
    ])('rejects %s with 400', async (_label, body) => {
      const lot = await createLot();

      const response = await t.http().patch(`/v1/venue/lots/${lot.id}`).set(...bearer(cashierToken)).send(body).expect(400);

      expect((response.body as ErrorBody).code).toBe('VALIDATION_ERROR');
    });

    it('answers 404 for a missing lot', async () => {
      await t
        .http()
        .patch('/v1/venue/lots/0b1c2d3e-4f5a-4b6c-8d7e-9f0a1b2c3d4e')
        .set(...bearer(cashierToken))
        .send({ version: 1, quantity: 2 })
        .expect(404);
    });
  });

  describe('POST /v1/venue/lots/{lotId}/publish', () => {
    it('moves a draft to active, stamps published_at and logs who did it', async () => {
      const lot = await createLot();

      const published = await publish(lot.id);

      expect(published.status).toBe('active');
      expect(published.version).toBe(2);
      expect(published.published_at).not.toBeNull();
      const history = await t.pool.query<{ changed_by: string }>(
        `SELECT changed_by FROM lot_status_history WHERE lot_id = $1 AND from_status = 'draft' AND to_status = 'active'`,
        [lot.id],
      );
      expect(history.rows).toEqual([{ changed_by: cashierId }]);
    });

    it('answers 409 INVALID_STATE_TRANSITION for an active lot', async () => {
      const lot = await createLot();
      await publish(lot.id);

      const response = await t.http().post(`/v1/venue/lots/${lot.id}/publish`).set(...bearer(cashierToken)).expect(409);

      expect(response.body).toEqual({
        code: 'INVALID_STATE_TRANSITION',
        message: 'Transition from status active to active is not allowed.',
        details: { current: 'active' },
      });
    });

    it('refuses a draft whose quantity is 0', async () => {
      const lot = await createLot();
      await t.http().patch(`/v1/venue/lots/${lot.id}`).set(...bearer(cashierToken)).send({ version: 1, quantity: 0 }).expect(200);

      const response = await t.http().post(`/v1/venue/lots/${lot.id}/publish`).set(...bearer(cashierToken)).expect(400);

      expect((response.body as ErrorBody).code).toBe('VALIDATION_ERROR');
    });

    it('refuses a draft whose pickup window has already ended', async () => {
      const lot = await createLot(croissants({ pickup_from: inHours(-3), pickup_to: inHours(-1) }));

      const response = await t.http().post(`/v1/venue/lots/${lot.id}/publish`).set(...bearer(cashierToken)).expect(400);

      expect((response.body as ErrorBody).code).toBe('VALIDATION_ERROR');
    });

    it('answers 404 for a lot of another venue', async () => {
      const otherVenue = await t.createVenue({ name: 'Кав\'ярня «Зерно»' });
      await t.createStaff({ venueId: otherVenue, login: 'cashier.other', role: 'cashier' });
      const foreign = await createLot(croissants(), (await t.login('cashier.other')).access_token);

      await t.http().post(`/v1/venue/lots/${foreign.id}/publish`).set(...bearer(cashierToken)).expect(404);
    });
  });

  describe('POST /v1/venue/lots/{lotId}/withdraw', () => {
    it('moves an active lot to withdrawn', async () => {
      const lot = await createLot();
      const published = await publish(lot.id);

      const response = await t.http().post(`/v1/venue/lots/${lot.id}/withdraw`).set(...bearer(adminToken)).expect(200);

      expect(response.body).toMatchObject({ status: 'withdrawn', version: published.version + 1 });
    });

    it('answers 409 INVALID_STATE_TRANSITION for a draft', async () => {
      const lot = await createLot();

      const response = await t.http().post(`/v1/venue/lots/${lot.id}/withdraw`).set(...bearer(cashierToken)).expect(409);

      expect(response.body).toEqual({
        code: 'INVALID_STATE_TRANSITION',
        message: 'Transition from status draft to withdrawn is not allowed.',
        details: { current: 'draft' },
      });
    });
  });

  describe('POST /v1/venue/lots/{lotId}/unpublish', () => {
    async function order(lotId: string): Promise<void> {
      const { key } = await createApiKey(t.pool, 'b2c-module');
      await t
        .http()
        .post('/v1/orders')
        .set('X-API-Key', key)
        .send({ order_id: randomUUID(), lot_id: lotId, quantity: 1, unit_price_minor: 4500, currency: 'UAH', purchased_at: new Date().toISOString() })
        .expect(201);
    }

    it('returns an active lot without orders to drafts and logs who did it', async () => {
      const lot = await createLot(croissants({ pickup_from: inHours(-1) }));
      const published = await publish(lot.id);

      const response = await t.http().post(`/v1/venue/lots/${lot.id}/unpublish`).set(...bearer(cashierToken)).expect(200);

      expect(response.body).toMatchObject({ status: 'draft', version: published.version + 1 });
      const history = await t.pool.query<{ from_status: string; to_status: string; changed_by: string }>(
        'SELECT from_status, to_status, changed_by FROM lot_status_history WHERE lot_id = $1 ORDER BY changed_at DESC, id DESC LIMIT 1',
        [lot.id],
      );
      expect(history.rows[0]).toEqual({ from_status: 'active', to_status: 'draft', changed_by: cashierId });
      await t.http().get(`/v1/lots/${lot.id}`).set('X-API-Key', (await createApiKey(t.pool, 'feed')).key).expect(404);
    });

    it('is available to the admin role too', async () => {
      const lot = await createLot();
      await publish(lot.id);

      await t.http().post(`/v1/venue/lots/${lot.id}/unpublish`).set(...bearer(adminToken)).expect(200);
    });

    it('answers 409 LOT_HAS_ORDERS once the lot has an order and keeps it active', async () => {
      const lot = await createLot(croissants({ pickup_from: inHours(-1) }));
      await publish(lot.id);
      await order(lot.id);

      const response = await t.http().post(`/v1/venue/lots/${lot.id}/unpublish`).set(...bearer(cashierToken)).expect(409);

      expect((response.body as ErrorBody).code).toBe('LOT_HAS_ORDERS');
      const after = await t.http().get(`/v1/venue/lots/${lot.id}`).set(...bearer(cashierToken)).expect(200);
      expect((after.body as VenueLotBody).status).toBe('active');
    });

    it('answers 409 INVALID_STATE_TRANSITION for a draft', async () => {
      const lot = await createLot();

      const response = await t.http().post(`/v1/venue/lots/${lot.id}/unpublish`).set(...bearer(cashierToken)).expect(409);

      expect(response.body).toEqual({
        code: 'INVALID_STATE_TRANSITION',
        message: 'Transition from status draft to draft is not allowed.',
        details: { current: 'draft' },
      });
    });

    it('answers 404 for a lot of another venue', async () => {
      const otherVenue = await t.createVenue({ name: 'Кав\'ярня «Зерно»' });
      await t.createStaff({ venueId: otherVenue, login: 'cashier.other', role: 'cashier' });
      const foreign = await createLot(croissants(), (await t.login('cashier.other')).access_token);
      await publish(foreign.id, (await t.login('cashier.other')).access_token);

      await t.http().post(`/v1/venue/lots/${foreign.id}/unpublish`).set(...bearer(cashierToken)).expect(404);
    });
  });
  describe('source and below-cost hint (PRD 4.12-4.13)', () => {
    const adminGet = (id: string) => t.http().get(`/v1/venue/lots/${id}`).set(...bearer(adminToken));
    const cashierGet = (id: string) => t.http().get(`/v1/venue/lots/${id}`).set(...bearer(cashierToken));

    /** A menu item with a cost of 4000 kopiykas (floor 5000 at the 25 % markup), set up through SQL. */
    async function costedItem(): Promise<string> {
      await t.pool.query('UPDATE venues SET min_markup_percent = 25 WHERE id = $1', [venueId]);
      const category = await t.pool.query<{ id: string }>(
        `INSERT INTO categories (venue_id, name) VALUES ($1, 'Супи') RETURNING id`,
        [venueId],
      );
      const item = await t.pool.query<{ id: string }>(
        `INSERT INTO menu_items (venue_id, category_id, name, base_price_minor, cost_price_minor)
         VALUES ($1, $2, 'Борщ', 12000, 4000) RETURNING id`,
        [venueId, category.rows[0]?.id],
      );
      return item.rows[0]?.id as string;
    }

    it('gives a Snap & Sell or manual lot source manual and below_cost false, and hides the floor from a cashier', async () => {
      const lot = await createLot(croissants());

      const asCashier = (await cashierGet(lot.id).expect(200)).body as VenueLotBody;
      expect(asCashier).toMatchObject({ source: 'manual', below_cost: false });
      expect(asCashier).not.toHaveProperty('price_floor_minor');
    });

    it('gives a lot with pos_import_date source pos', async () => {
      const lot = await createLot(croissants());
      await t.pool.query(`UPDATE lots SET pos_import_date = CURRENT_DATE WHERE id = $1`, [lot.id]);

      expect(((await cashierGet(lot.id).expect(200)).body as VenueLotBody).source).toBe('pos');
      expect(((await adminGet(lot.id).expect(200)).body as VenueLotBody).source).toBe('pos');
    });

    it('shows the admin price_floor_minor (cost plus markup, rounded up) and null without a cost', async () => {
      const menuItemId = await costedItem();
      const costed = await createLot(croissants({ menu_item_id: menuItemId, base_price_minor: 6000 }));
      const plain = await createLot(croissants());

      expect(((await adminGet(costed.id).expect(200)).body as VenueLotBody).price_floor_minor).toBe(5000);
      expect(((await adminGet(plain.id).expect(200)).body as VenueLotBody).price_floor_minor).toBeNull();
      expect(await cashierGet(costed.id).expect(200)).toHaveProperty('body.below_cost', false);
      expect((await cashierGet(costed.id).expect(200)).body).not.toHaveProperty('price_floor_minor');
    });

    it('saves a manual price below the floor and flags it for every role', async () => {
      const menuItemId = await costedItem();

      const lot = await createLot(croissants({ menu_item_id: menuItemId, base_price_minor: 4999 }));

      expect(lot).toMatchObject({ base_price_minor: 4999, below_cost: true });
      expect(((await adminGet(lot.id).expect(200)).body as VenueLotBody)).toMatchObject({ below_cost: true, price_floor_minor: 5000 });
      expect(((await cashierGet(lot.id).expect(200)).body as VenueLotBody).below_cost).toBe(true);
    });

    it('does not flag a price exactly at the floor, and re-evaluates after a price change', async () => {
      const menuItemId = await costedItem();
      const lot = await createLot(croissants({ menu_item_id: menuItemId, base_price_minor: 5000 }));
      expect(lot.below_cost).toBe(false);

      const lowered = await t
        .http()
        .patch(`/v1/venue/lots/${lot.id}`)
        .set(...bearer(cashierToken))
        .send({ version: lot.version, base_price_minor: 3000 })
        .expect(200);
      expect((lowered.body as VenueLotBody).below_cost).toBe(true);
    });

    it('carries source and below_cost in the list, with price_floor_minor for the admin only', async () => {
      const menuItemId = await costedItem();
      await createLot(croissants({ menu_item_id: menuItemId, base_price_minor: 4000 }));

      const adminList = await t.http().get('/v1/venue/lots').set(...bearer(adminToken)).expect(200);
      expect((adminList.body as PageBody).items[0]).toMatchObject({ source: 'manual', below_cost: true, price_floor_minor: 5000 });
      const cashierList = await t.http().get('/v1/venue/lots').set(...bearer(cashierToken)).expect(200);
      expect((cashierList.body as PageBody).items[0]).toMatchObject({ source: 'manual', below_cost: true });
      expect((cashierList.body as PageBody).items[0]).not.toHaveProperty('price_floor_minor');
    });
  });
});
