import { createTestApp, TestApp } from './support/test-app';

interface CategoryBody {
  id: string;
  name: string;
}

interface MenuItemBody {
  id: string;
  name: string;
  category_id: string;
  base_price_minor: number;
  allergens: string[];
  photo_url: string | null;
  version: number;
  created_at: string;
  updated_at: string;
  cost_price_minor?: number | null;
  discount_percent?: number | null;
  source?: string;
}

interface ErrorBody {
  code: string;
  message: string;
  details?: Record<string, unknown>;
}

/** What a cashier sees: no cost and no discount (PRD 4.13). */
const MENU_ITEM_KEYS = [
  'allergens',
  'base_price_minor',
  'category_id',
  'created_at',
  'external_id',
  'id',
  'name',
  'photo_url',
  'source',
  'updated_at',
  'version',
];

const ADMIN_MENU_ITEM_KEYS = [...MENU_ITEM_KEYS, 'cost_price_minor', 'discount_percent'].sort();

/** The cashier view of an item the admin sees. */
function forCashier(item: MenuItemBody): Omit<MenuItemBody, 'cost_price_minor' | 'discount_percent'> {
  const rest = { ...item };
  delete rest.cost_price_minor;
  delete rest.discount_percent;
  return rest;
}

describe('Venue menu and categories', () => {
  let t: TestApp;
  let venueId: string;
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
    await t.createStaff({ venueId, login: 'cashier.olena', role: 'cashier' });
    await t.createStaff({ venueId, login: 'admin.maria', role: 'admin' });
    cashierToken = (await t.login('cashier.olena')).access_token;
    adminToken = (await t.login('admin.maria')).access_token;
  });

  const bearer = (token: string): [string, string] => ['Authorization', `Bearer ${token}`];

  async function createCategory(name = 'Випічка', token = adminToken): Promise<CategoryBody> {
    const response = await t.http().post('/v1/venue/categories').set(...bearer(token)).send({ name }).expect(201);
    return response.body as CategoryBody;
  }

  async function createItem(body: Record<string, unknown>, token = adminToken): Promise<MenuItemBody> {
    const response = await t.http().post('/v1/venue/menu-items').set(...bearer(token)).send(body).expect(201);
    return response.body as MenuItemBody;
  }

  async function otherVenueAdmin(): Promise<string> {
    const otherVenue = await t.createVenue({ name: 'Кав\'ярня «Зерно»' });
    await t.createStaff({ venueId: otherVenue, login: 'admin.other', role: 'admin' });
    return (await t.login('admin.other')).access_token;
  }

  describe('categories', () => {
    it('creates categories and lists them in the order they were added', async () => {
      const bakery = await createCategory('Випічка');
      const drinks = await createCategory('Напої');

      expect(Object.keys(bakery).sort()).toEqual(['id', 'name']);
      const response = await t.http().get('/v1/venue/categories').set(...bearer(adminToken)).expect(200);
      expect(response.body).toEqual({ items: [bakery, drinks] });
    });

    it('lets a cashier read categories but not change them', async () => {
      const bakery = await createCategory();

      const list = await t.http().get('/v1/venue/categories').set(...bearer(cashierToken)).expect(200);
      expect(list.body).toEqual({ items: [bakery] });

      const create = await t.http().post('/v1/venue/categories').set(...bearer(cashierToken)).send({ name: 'Напої' }).expect(403);
      expect((create.body as ErrorBody).code).toBe('FORBIDDEN');
      await t.http().patch(`/v1/venue/categories/${bakery.id}`).set(...bearer(cashierToken)).send({ name: 'X' }).expect(403);
      await t.http().delete(`/v1/venue/categories/${bakery.id}`).set(...bearer(cashierToken)).expect(403);
    });

    it('requires a token', async () => {
      await t.http().get('/v1/venue/categories').expect(401);
    });

    it('answers 409 CATEGORY_NAME_TAKEN for a name already used in the venue, but not in another venue', async () => {
      await createCategory('Випічка');

      const response = await t.http().post('/v1/venue/categories').set(...bearer(adminToken)).send({ name: 'Випічка' }).expect(409);
      expect((response.body as ErrorBody).code).toBe('CATEGORY_NAME_TAKEN');

      await createCategory('Випічка', await otherVenueAdmin());
    });

    it('validates the name', async () => {
      for (const name of ['', 'x'.repeat(101), 5]) {
        const response = await t.http().post('/v1/venue/categories').set(...bearer(adminToken)).send({ name }).expect(400);
        expect((response.body as ErrorBody).code).toBe('VALIDATION_ERROR');
      }
    });

    it('renames a category', async () => {
      const bakery = await createCategory('Випічка');
      await createCategory('Напої');

      const response = await t
        .http()
        .patch(`/v1/venue/categories/${bakery.id}`)
        .set(...bearer(adminToken))
        .send({ name: 'Хліб і випічка' })
        .expect(200);
      expect(response.body).toEqual({ id: bakery.id, name: 'Хліб і випічка' });

      const taken = await t.http().patch(`/v1/venue/categories/${bakery.id}`).set(...bearer(adminToken)).send({ name: 'Напої' }).expect(409);
      expect((taken.body as ErrorBody).code).toBe('CATEGORY_NAME_TAKEN');
    });

    it('deletes an empty category, refuses one with menu items', async () => {
      const bakery = await createCategory('Випічка');
      const drinks = await createCategory('Напої');
      await createItem({ name: 'Круасан', category_id: bakery.id, base_price_minor: 9500 });

      const refused = await t.http().delete(`/v1/venue/categories/${bakery.id}`).set(...bearer(adminToken)).expect(409);
      expect(refused.body).toEqual({
        code: 'CATEGORY_NOT_EMPTY',
        message: 'Category contains menu items.',
        details: { menu_items_count: 1 },
      });

      await t.http().delete(`/v1/venue/categories/${drinks.id}`).set(...bearer(adminToken)).expect(204);
      const list = await t.http().get('/v1/venue/categories').set(...bearer(adminToken)).expect(200);
      expect(list.body).toEqual({ items: [bakery] });
    });

    it('answers 404 for a category of another venue and 400 for a malformed id', async () => {
      const foreign = await createCategory('Випічка', await otherVenueAdmin());

      await t.http().patch(`/v1/venue/categories/${foreign.id}`).set(...bearer(adminToken)).send({ name: 'X' }).expect(404);
      await t.http().delete(`/v1/venue/categories/${foreign.id}`).set(...bearer(adminToken)).expect(404);
      const malformed = await t.http().delete('/v1/venue/categories/abc').set(...bearer(adminToken)).expect(400);
      expect((malformed.body as ErrorBody).code).toBe('VALIDATION_ERROR');
    });
  });

  describe('menu items', () => {
    let bakery: CategoryBody;
    let drinks: CategoryBody;

    beforeEach(async () => {
      bakery = await createCategory('Випічка');
      drinks = await createCategory('Напої');
    });

    const croissant = (overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
      name: 'Круасан з мигдалем',
      category_id: bakery.id,
      base_price_minor: 9500,
      allergens: ['gluten', 'nuts', 'milk'],
      ...overrides,
    });

    it('creates a menu item with exactly the contract fields', async () => {
      const item = await createItem(croissant());

      expect(Object.keys(item).sort()).toEqual(ADMIN_MENU_ITEM_KEYS);
      expect(item).toMatchObject({ cost_price_minor: null, discount_percent: null, source: 'manual' });
      expect(item).toMatchObject({
        name: 'Круасан з мигдалем',
        category_id: bakery.id,
        base_price_minor: 9500,
        allergens: ['gluten', 'nuts', 'milk'],
        photo_url: null,
        version: 1,
      });
    });

    it('defaults allergens to an empty list', async () => {
      const item = await createItem({ name: 'Кава фільтр', category_id: drinks.id, base_price_minor: 5500 });

      expect(item.allergens).toEqual([]);
    });

    it('lists the venue menu in the order items were added, optionally by category', async () => {
      const first = await createItem(croissant());
      const coffee = await createItem({ name: 'Кава фільтр', category_id: drinks.id, base_price_minor: 5500 });
      const bread = await createItem(croissant({ name: 'Багет житній', base_price_minor: 4800 }));

      const all = await t.http().get('/v1/venue/menu-items').set(...bearer(cashierToken)).expect(200);
      expect(all.body).toEqual({ items: [first, coffee, bread].map(forCashier) });

      const onlyBakery = await t
        .http()
        .get('/v1/venue/menu-items')
        .query({ category_id: bakery.id })
        .set(...bearer(adminToken))
        .expect(200);
      expect(onlyBakery.body).toEqual({ items: [first, bread] });
    });

    it('answers 400 for a malformed category filter', async () => {
      await t.http().get('/v1/venue/menu-items').query({ category_id: 'abc' }).set(...bearer(adminToken)).expect(400);
    });

    it('returns one item to a cashier and answers 404 for another venue', async () => {
      const item = await createItem(croissant());
      const otherToken = await otherVenueAdmin();
      const otherCategory = await createCategory('Випічка', otherToken);
      const foreign = await createItem(croissant({ category_id: otherCategory.id }), otherToken);

      const response = await t.http().get(`/v1/venue/menu-items/${item.id}`).set(...bearer(cashierToken)).expect(200);
      expect(response.body).toEqual(forCashier(item));

      const notFound = await t.http().get(`/v1/venue/menu-items/${foreign.id}`).set(...bearer(adminToken)).expect(404);
      expect((notFound.body as ErrorBody).code).toBe('NOT_FOUND');
      await t.http().get('/v1/venue/menu-items/abc').set(...bearer(adminToken)).expect(400);
    });

    it('refuses a category of another venue with 404', async () => {
      const otherToken = await otherVenueAdmin();
      const foreignCategory = await createCategory('Напої', otherToken);

      const response = await t
        .http()
        .post('/v1/venue/menu-items')
        .set(...bearer(adminToken))
        .send(croissant({ category_id: foreignCategory.id }))
        .expect(404);
      expect((response.body as ErrorBody).code).toBe('NOT_FOUND');
    });

    it('validates the fields', async () => {
      const invalid = [
        croissant({ name: '' }),
        croissant({ name: 'x'.repeat(201) }),
        croissant({ base_price_minor: 0 }),
        croissant({ base_price_minor: 10_000_001 }),
        croissant({ base_price_minor: 12.5 }),
        croissant({ category_id: 'abc' }),
        croissant({ allergens: Array.from({ length: 21 }, (_, i) => `a${String(i)}`) }),
        croissant({ photo_url: 'https://example.com/a.jpg' }),
        { name: 'Без категорії', base_price_minor: 100 },
      ];
      for (const body of invalid) {
        const response = await t.http().post('/v1/venue/menu-items').set(...bearer(adminToken)).send(body).expect(400);
        expect((response.body as ErrorBody).code).toBe('VALIDATION_ERROR');
      }
    });

    it('does not let a cashier create, change or delete menu items', async () => {
      const item = await createItem(croissant());

      const create = await t.http().post('/v1/venue/menu-items').set(...bearer(cashierToken)).send(croissant()).expect(403);
      expect((create.body as ErrorBody).code).toBe('FORBIDDEN');
      await t
        .http()
        .patch(`/v1/venue/menu-items/${item.id}`)
        .set(...bearer(cashierToken))
        .send({ version: 1, base_price_minor: 100 })
        .expect(403);
      await t.http().delete(`/v1/venue/menu-items/${item.id}`).set(...bearer(cashierToken)).expect(403);
    });

    it('changes only the sent fields and increments the version', async () => {
      const item = await createItem(croissant());

      const response = await t
        .http()
        .patch(`/v1/venue/menu-items/${item.id}`)
        .set(...bearer(adminToken))
        .send({ version: 1, base_price_minor: 9900, category_id: drinks.id, allergens: [] })
        .expect(200);

      expect(response.body).toMatchObject({
        id: item.id,
        name: 'Круасан з мигдалем',
        category_id: drinks.id,
        base_price_minor: 9900,
        allergens: [],
        version: 2,
        created_at: item.created_at,
      });
      expect(Date.parse((response.body as MenuItemBody).updated_at)).toBeGreaterThanOrEqual(Date.parse(item.updated_at));
    });

    it('answers 409 VERSION_CONFLICT for a stale version and keeps the item unchanged', async () => {
      const item = await createItem(croissant());
      await t.http().patch(`/v1/venue/menu-items/${item.id}`).set(...bearer(adminToken)).send({ version: 1, name: 'Круасан' }).expect(200);

      const response = await t
        .http()
        .patch(`/v1/venue/menu-items/${item.id}`)
        .set(...bearer(adminToken))
        .send({ version: 1, name: 'Інша назва' })
        .expect(409);

      expect(response.body).toEqual({
        code: 'VERSION_CONFLICT',
        message: 'Menu item was modified by another request.',
        details: { expected: 1, actual: 2 },
      });
      const current = await t.http().get(`/v1/venue/menu-items/${item.id}`).set(...bearer(adminToken)).expect(200);
      expect((current.body as MenuItemBody).name).toBe('Круасан');
    });

    it('requires the version and at least one field, validates the changes', async () => {
      const item = await createItem(croissant());
      const invalid = [
        { name: 'Без версії' },
        { version: 1 },
        { version: 1, name: '' },
        { version: 1, base_price_minor: 0 },
        { version: 1, name: null },
        { version: 1, photo_url: 'https://example.com/a.jpg' },
      ];
      for (const body of invalid) {
        const response = await t.http().patch(`/v1/venue/menu-items/${item.id}`).set(...bearer(adminToken)).send(body).expect(400);
        expect((response.body as ErrorBody).code).toBe('VALIDATION_ERROR');
      }
    });

    it('answers 404 when changing or deleting an item of another venue, or moving to its category', async () => {
      const item = await createItem(croissant());
      const otherToken = await otherVenueAdmin();
      const otherCategory = await createCategory('Випічка', otherToken);
      const foreign = await createItem(croissant({ category_id: otherCategory.id }), otherToken);

      await t.http().patch(`/v1/venue/menu-items/${foreign.id}`).set(...bearer(adminToken)).send({ version: 1, name: 'X' }).expect(404);
      await t.http().delete(`/v1/venue/menu-items/${foreign.id}`).set(...bearer(adminToken)).expect(404);
      await t
        .http()
        .patch(`/v1/venue/menu-items/${item.id}`)
        .set(...bearer(adminToken))
        .send({ version: 1, category_id: otherCategory.id })
        .expect(404);
    });

    describe('cost and discount (PRD 4.12-4.13)', () => {
      /** An item imported from the POS: set up directly, the API cannot create one. */
      async function posItem(overrides: { cost?: number | null; discount?: number | null } = {}): Promise<MenuItemBody> {
        const inserted = await t.pool.query<{ id: string }>(
          `INSERT INTO menu_items (venue_id, category_id, name, base_price_minor, source, external_id, cost_price_minor, discount_percent)
           VALUES ($1, $2, 'Борщ', 12000, 'pos', 'poster-1', $3, $4) RETURNING id`,
          [venueId, bakery.id, overrides.cost === undefined ? 4000 : overrides.cost, overrides.discount ?? null],
        );
        const response = await t.http().get(`/v1/venue/menu-items/${inserted.rows[0]?.id ?? ''}`).set(...bearer(adminToken)).expect(200);
        return response.body as MenuItemBody;
      }

      const patch = (id: string, body: Record<string, unknown>, token = adminToken) =>
        t.http().patch(`/v1/venue/menu-items/${id}`).set(...bearer(token)).send(body);

      it('shows the admin cost and discount, and the cashier neither key, in list and single reads', async () => {
        const item = await createItem({ name: 'Круасан', category_id: bakery.id, base_price_minor: 9500 });
        await patch(item.id, { version: 1, cost_price_minor: 3000, discount_percent: 30 }).expect(200);

        const adminOne = await t.http().get(`/v1/venue/menu-items/${item.id}`).set(...bearer(adminToken)).expect(200);
        expect(adminOne.body).toMatchObject({ cost_price_minor: 3000, discount_percent: 30 });
        const adminList = await t.http().get('/v1/venue/menu-items').set(...bearer(adminToken)).expect(200);
        expect((adminList.body as { items: MenuItemBody[] }).items[0]).toMatchObject({ cost_price_minor: 3000, discount_percent: 30 });

        const cashierOne = await t.http().get(`/v1/venue/menu-items/${item.id}`).set(...bearer(cashierToken)).expect(200);
        expect(Object.keys(cashierOne.body as object).sort()).toEqual(MENU_ITEM_KEYS);
        const cashierList = await t.http().get('/v1/venue/menu-items').set(...bearer(cashierToken)).expect(200);
        for (const row of (cashierList.body as { items: object[] }).items) {
          expect(Object.keys(row).sort()).toEqual(MENU_ITEM_KEYS);
        }
      });

      it('lets the admin set, change and clear cost and discount of a manual item', async () => {
        const item = await createItem({ name: 'Круасан', category_id: bakery.id, base_price_minor: 9500 });

        const set = await patch(item.id, { version: 1, cost_price_minor: 0, discount_percent: 10 }).expect(200);
        expect(set.body).toMatchObject({ cost_price_minor: 0, discount_percent: 10, version: 2 });
        const changed = await patch(item.id, { version: 2, cost_price_minor: 3200, discount_percent: 90 }).expect(200);
        expect(changed.body).toMatchObject({ cost_price_minor: 3200, discount_percent: 90 });
        const cleared = await patch(item.id, { version: 3, cost_price_minor: null, discount_percent: null }).expect(200);
        expect(cleared.body).toMatchObject({ cost_price_minor: null, discount_percent: null, version: 4 });
      });

      it('accepts cost and discount when creating a manual item', async () => {
        const item = await createItem({
          name: 'Багет',
          category_id: bakery.id,
          base_price_minor: 4800,
          cost_price_minor: 1500,
          discount_percent: 40,
        });
        expect(item).toMatchObject({ cost_price_minor: 1500, discount_percent: 40 });
      });

      it('validates discount 10-90 and cost >= 0 as whole numbers', async () => {
        const item = await createItem({ name: 'Круасан', category_id: bakery.id, base_price_minor: 9500 });
        const invalid = [
          { discount_percent: 9 },
          { discount_percent: 91 },
          { discount_percent: 0 },
          { discount_percent: 50.5 },
          { discount_percent: '50' },
          { cost_price_minor: -1 },
          { cost_price_minor: 10.5 },
          { cost_price_minor: '100' },
        ];
        for (const body of invalid) {
          const response = await patch(item.id, { version: 1, ...body }).expect(400);
          expect((response.body as ErrorBody).code).toBe('VALIDATION_ERROR');
        }
      });

      it('answers 403 when a cashier tries to change cost or discount', async () => {
        const item = await createItem({ name: 'Круасан', category_id: bakery.id, base_price_minor: 9500 });
        for (const body of [{ cost_price_minor: 100 }, { discount_percent: 20 }]) {
          const response = await patch(item.id, { version: 1, ...body }, cashierToken).expect(403);
          expect((response.body as ErrorBody).code).toBe('FORBIDDEN');
        }
        const current = await t.http().get(`/v1/venue/menu-items/${item.id}`).set(...bearer(adminToken)).expect(200);
        expect(current.body).toMatchObject({ cost_price_minor: null, discount_percent: null, version: 1 });
      });

      it('shows a POS item with source pos and its cost to the admin only', async () => {
        const item = await posItem();
        expect(item).toMatchObject({ source: 'pos', external_id: 'poster-1', cost_price_minor: 4000, discount_percent: null });

        const cashierView = await t.http().get(`/v1/venue/menu-items/${item.id}`).set(...bearer(cashierToken)).expect(200);
        expect(cashierView.body).toMatchObject({ source: 'pos' });
        expect(cashierView.body).not.toHaveProperty('cost_price_minor');
        expect(cashierView.body).not.toHaveProperty('discount_percent');
      });

      it('refuses to change name, price or cost of a POS item, even together with the discount', async () => {
        const item = await posItem();
        for (const body of [{ name: 'Інша назва' }, { base_price_minor: 9900 }, { cost_price_minor: 100 }, { name: 'X', discount_percent: 20 }]) {
          const response = await patch(item.id, { version: item.version, ...body }).expect(400);
          expect((response.body as ErrorBody).code).toBe('VALIDATION_ERROR');
        }
        const current = await t.http().get(`/v1/venue/menu-items/${item.id}`).set(...bearer(adminToken)).expect(200);
        expect(current.body).toMatchObject({ name: 'Борщ', base_price_minor: 12000, cost_price_minor: 4000, discount_percent: null });
      });

      it('allows the admin to set and clear the discount of a POS item', async () => {
        const item = await posItem();

        const set = await patch(item.id, { version: item.version, discount_percent: 25 }).expect(200);
        expect(set.body).toMatchObject({ discount_percent: 25, name: 'Борщ', cost_price_minor: 4000 });
        const cleared = await patch(item.id, { version: item.version + 1, discount_percent: null }).expect(200);
        expect(cleared.body).toMatchObject({ discount_percent: null });
      });
    });

    it('deletes an item; lots made from it keep their own copy and lose the link', async () => {
      const item = await createItem(croissant());
      const lot = await t.pool.query<{ id: string }>(
        `INSERT INTO lots (venue_id, menu_item_id, name, base_price_minor, quantity, pickup_from, pickup_to)
         VALUES ($1, $2, 'Круасан з мигдалем', 4500, 3, now(), now() + interval '2 hours') RETURNING id`,
        [venueId, item.id],
      );

      await t.http().delete(`/v1/venue/menu-items/${item.id}`).set(...bearer(adminToken)).expect(204);

      await t.http().get(`/v1/venue/menu-items/${item.id}`).set(...bearer(adminToken)).expect(404);
      const stored = await t.pool.query<{ menu_item_id: string | null; name: string }>(
        'SELECT menu_item_id, name FROM lots WHERE id = $1',
        [lot.rows[0]?.id],
      );
      expect(stored.rows[0]).toEqual({ menu_item_id: null, name: 'Круасан з мигдалем' });
      await t.http().delete(`/v1/venue/menu-items/${item.id}`).set(...bearer(adminToken)).expect(404);
    });
  });
});
