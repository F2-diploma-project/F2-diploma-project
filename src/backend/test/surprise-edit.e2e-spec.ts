import { createTestApp, TestApp } from './support/test-app';

interface Lot {
  id: string;
  name: string;
  version: number;
  status: string;
  base_price_minor: number;
  quantity: number;
  allergens: string[];
  is_surprise: boolean;
  estimated_value_minor: number | null;
  surprise_hint: string | null;
  menu_item_ids: string[];
  estimated_value_manual: boolean;
  price_manual: boolean;
}

const HOUR = 60 * 60 * 1000;
const inHours = (hours: number): string => new Date(Date.now() + hours * HOUR).toISOString();

describe('Surprise lots: editing, publishing and menu changes (Slice 4)', () => {
  let t: TestApp;
  let venueId: string;
  let otherVenueId: string;
  let token: string;
  let m1: string;
  let m2: string;
  let m3: string;
  let foreignItem: string;
  let categorySeq = 0;

  beforeAll(async () => {
    t = await createTestApp();
  });

  afterAll(async () => {
    await t.close();
  });

  async function menuItem(forVenue: string, name: string, price: number, allergens: string[]): Promise<string> {
    categorySeq += 1;
    const category = await t.pool.query<{ id: string }>('INSERT INTO categories (venue_id, name) VALUES ($1, $2) RETURNING id', [
      forVenue,
      `Випічка ${String(categorySeq)}`,
    ]);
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
    m1 = await menuItem(venueId, 'Круасан', 6000, ['gluten', 'milk']);
    m2 = await menuItem(venueId, 'Тістечко', 4000, ['milk', 'eggs']);
    m3 = await menuItem(venueId, 'Пиріжок', 2000, ['sesame']);
    foreignItem = await menuItem(otherVenueId, 'Чужий круасан', 5000, []);
  });

  const bearer = (): [string, string] => ['Authorization', `Bearer ${token}`];

  async function create(overrides: Record<string, unknown> = {}): Promise<Lot> {
    const body = {
      is_surprise: true,
      surprise_hint: 'Випічка',
      menu_item_ids: [m1, m2],
      quantity: 5,
      pickup_from: inHours(1),
      pickup_to: inHours(3),
      ...overrides,
    };
    return (await t.http().post('/v1/venue/lots').set(...bearer()).send(body).expect(201)).body as Lot;
  }

  const patch = (lot: Pick<Lot, 'id' | 'version'>, body: Record<string, unknown>) =>
    t
      .http()
      .patch(`/v1/venue/lots/${lot.id}`)
      .set(...bearer())
      .send({ version: lot.version, ...body });

  const stored = async (lotId: string) =>
    (
      await t.pool.query<{ is_surprise: boolean; base_price_minor: number; estimated_value_minor: number; allergens: string[]; items: string[] }>(
        `SELECT is_surprise, base_price_minor, estimated_value_minor, allergens,
           COALESCE((SELECT array_agg(menu_item_id ORDER BY menu_item_id) FROM lot_surprise_items WHERE lot_id = l.id), '{}') AS items
         FROM lots l WHERE id = $1`,
        [lotId],
      )
    ).rows[0];

  it('replaces the items and recalculates allergens, value and price (TC-7.1)', async () => {
    const lot = await create();
    const res = await patch(lot, { menu_item_ids: [m2, m3] }).expect(200);
    expect(res.body).toMatchObject({ estimated_value_minor: 6000, base_price_minor: 3000, allergens: ['milk', 'eggs', 'sesame'], version: 2 });
    expect([...(res.body as Lot).menu_item_ids].sort()).toEqual([m2, m3].sort());
    expect((await stored(lot.id))?.items).toEqual([m2, m3].sort());
  });

  it('recalculates allergens from the current items on any edit (TC-7.11, TC-13.2)', async () => {
    const lot = await create();
    await t.pool.query(`UPDATE menu_items SET allergens = '{gluten}' WHERE id = $1`, [m2]);
    const feedBefore = await stored(lot.id);
    expect(feedBefore?.allergens).toEqual(['gluten', 'milk', 'eggs']);
    const res = await patch(lot, { quantity: 3 }).expect(200);
    expect(res.body).toMatchObject({ quantity: 3, allergens: ['gluten', 'milk'] });
    expect((await stored(lot.id))?.items).toEqual([m1, m2].sort());
  });

  describe('manual and suggested values (TC-7.13, TC-7.14, TC-7.19)', () => {
    const cases = [
      { valueManual: false, priceManual: false, itemsChanged: false },
      { valueManual: false, priceManual: false, itemsChanged: true },
      { valueManual: false, priceManual: true, itemsChanged: false },
      { valueManual: false, priceManual: true, itemsChanged: true },
      { valueManual: true, priceManual: false, itemsChanged: false },
      { valueManual: true, priceManual: false, itemsChanged: true },
      { valueManual: true, priceManual: true, itemsChanged: false },
      { valueManual: true, priceManual: true, itemsChanged: true },
    ];
    it.each(cases)('value manual $valueManual, price manual $priceManual, items changed $itemsChanged', async (c) => {
      // Created over M1+M2 (value 10000); edited to M1+M3 (suggested value 8000, price 4000).
      const lot = await create({
        ...(c.valueManual ? { estimated_value_minor: 15000 } : {}),
        ...(c.priceManual ? { base_price_minor: 3000 } : {}),
      });
      const res = await patch(lot, c.itemsChanged ? { menu_item_ids: [m1, m3] } : { quantity: 4 }).expect(200);
      const value = c.valueManual ? 15000 : c.itemsChanged ? 8000 : 10000;
      const price = c.priceManual ? 3000 : value / 2;
      expect(res.body).toMatchObject({
        estimated_value_minor: value,
        base_price_minor: price,
        estimated_value_manual: c.valueManual,
        price_manual: c.priceManual,
      });
    });

    it('a value or price sent in PATCH becomes manual (TC-7.14)', async () => {
      const lot = await create();
      const valued = (await patch(lot, { estimated_value_minor: 20000 }).expect(200)).body as Lot;
      expect(valued).toMatchObject({ estimated_value_minor: 20000, base_price_minor: 10000, estimated_value_manual: true, price_manual: false });
      const priced = (await patch(valued, { base_price_minor: 9000 }).expect(200)).body as Lot;
      expect(priced).toMatchObject({ base_price_minor: 9000, price_manual: true });
      // Both lowered below the old price: the other write order keeps value > price at every step.
      const lowered = (await patch(priced, { estimated_value_minor: 3000, base_price_minor: 2000 }).expect(200)).body as Lot;
      expect(lowered).toMatchObject({ estimated_value_minor: 3000, base_price_minor: 2000 });
    });
  });

  describe('price rules on edit (TC-7.8, TC-7.9, TC-7.18)', () => {
    it('rejects a price not below the value, under 1 hryvnia, and zero quantity', async () => {
      const lot = await create();
      await patch(lot, { base_price_minor: 10000 }).expect(400);
      await patch(lot, { base_price_minor: 99 }).expect(400);
      await patch(lot, { quantity: 0 }).expect(400);
      expect(await stored(lot.id)).toMatchObject({ base_price_minor: 5000, estimated_value_minor: 10000 });
    });

    it('a manual price above the new suggested value fails and changes nothing (TC-7.9)', async () => {
      const lot = await create({ base_price_minor: 4000 });
      await patch(lot, { menu_item_ids: [m3] }).expect(400);
      expect(await stored(lot.id)).toMatchObject({ base_price_minor: 4000, estimated_value_minor: 10000, items: [m1, m2].sort() });
    });
  });

  describe('fields and types that cannot change (TC-8.4, TC-8.5, TC-8.9, TC-8.10)', () => {
    it('keeps the lot a surprise and its name and allergens the server’s', async () => {
      const lot = await create();
      await patch(lot, { is_surprise: false }).expect(400);
      await patch(lot, { is_bundle: true }).expect(400);
      await patch(lot, { name: 'Інша назва' }).expect(400);
      await patch(lot, { allergens: ['milk'] }).expect(400);
      expect((await stored(lot.id))?.is_surprise).toBe(true);
    });

    it('builds the name again from a new hint (PRD 4.14.1)', async () => {
      const lot = await create();
      const res = await patch(lot, { surprise_hint: 'Десерти' }).expect(200);
      expect(res.body).toMatchObject({ name: 'Сюрприз · Десерти', surprise_hint: 'Десерти' });
    });

    it('refuses surprise fields on a plain lot', async () => {
      const plain = (
        await t
          .http()
          .post('/v1/venue/lots')
          .set(...bearer())
          .send({ name: 'Круасан', base_price_minor: 4500, quantity: 2, pickup_from: inHours(1), pickup_to: inHours(3) })
          .expect(201)
      ).body as Lot;
      await patch(plain, { menu_item_ids: [m1] }).expect(400);
      await patch(plain, { surprise_hint: 'Випічка' }).expect(400);
      await patch(plain, { quantity: 3 }).expect(200);
    });
  });

  describe('state, ownership and missing lots (TC-7.5, TC-7.7, TC-7.10, TC-7.16)', () => {
    it('edits an active surprise like a plain lot and refuses a withdrawn one', async () => {
      const lot = await create();
      const active = (await t.http().post(`/v1/venue/lots/${lot.id}/publish`).set(...bearer()).expect(200)).body as Lot;
      const edited = (await patch(active, { quantity: 2, pickup_to: inHours(4) }).expect(200)).body as Lot;
      expect(edited).toMatchObject({ status: 'active', quantity: 2 });
      const withdrawn = (await t.http().post(`/v1/venue/lots/${lot.id}/withdraw`).set(...bearer()).expect(200)).body as Lot;
      const refused = await patch(withdrawn, { quantity: 1 }).expect(409);
      const plainRefusal = await patch(withdrawn, { menu_item_ids: [m1] }).expect(409);
      expect(plainRefusal.body).toEqual(refused.body);
    });

    it('answers 409 to a stale version, 404 to an unknown lot, 400 to a bad id or an empty change', async () => {
      const lot = await create();
      await patch({ id: lot.id, version: 7 }, { quantity: 2 }).expect(409);
      await patch({ id: '0190a000-0000-7000-8000-000000000000', version: 1 }, { menu_item_ids: [m1] }).expect(404);
      await patch({ id: 'not-a-uuid', version: 1 }, { quantity: 2 }).expect(400);
      await patch(lot, {}).expect(400);
    });

    it('answers 404 to another venue’s item and changes nothing', async () => {
      const lot = await create();
      await patch(lot, { menu_item_ids: [m1, foreignItem] }).expect(404);
      expect((await stored(lot.id))?.items).toEqual([m1, m2].sort());
    });
  });

  describe('menu changes (TC-13.x, TC-7.3, TC-7.15)', () => {
    it('keeps the saved value, price and allergens when the menu changes (TC-13.1, TC-13.3)', async () => {
      const lot = await create();
      await t.pool.query('UPDATE menu_items SET base_price_minor = 9900 WHERE id = $1', [m1]);
      await t.pool.query('DELETE FROM menu_items WHERE id = $1', [m2]);
      expect(await stored(lot.id)).toMatchObject({
        base_price_minor: 5000,
        estimated_value_minor: 10000,
        allergens: ['gluten', 'milk', 'eggs'],
        items: [m1],
      });
    });

    it('a surprise with no items left stays on sale but cannot be published or edited without new items (TC-13.4, TC-7.3, TC-7.15, TC-13.5)', async () => {
      const draft = await create({ menu_item_ids: [m1] });
      const active = await create({ menu_item_ids: [m1], surprise_hint: 'Хліб' });
      const published = (await t.http().post(`/v1/venue/lots/${active.id}/publish`).set(...bearer()).expect(200)).body as Lot;
      await t.pool.query('DELETE FROM menu_items WHERE id = $1', [m1]);

      await t.http().post(`/v1/venue/lots/${draft.id}/publish`).set(...bearer()).expect(400);
      await patch(draft, { quantity: 2 }).expect(400);
      await patch(draft, { menu_item_ids: [m1] }).expect(404);
      const fixed = (await patch(draft, { menu_item_ids: [m3] }).expect(200)).body as Lot;
      expect(fixed.menu_item_ids).toEqual([m3]);

      const stillOnSale = await t.http().get(`/v1/venue/lots/${published.id}`).set(...bearer()).expect(200);
      expect(stillOnSale.body).toMatchObject({ status: 'active', menu_item_ids: [] });
    });

    it('an edit racing a menu item delete ends in 200 or 404, never 500, with no dangling links (TC-13.6)', async () => {
      for (let run = 0; run < 20; run += 1) {
        const item = await menuItem(venueId, `Еклер ${String(run)}`, 3000, ['milk']);
        const lot = await create({ menu_item_ids: [m1] });
        const [res] = await Promise.all([patch(lot, { menu_item_ids: [m1, item] }), t.pool.query('DELETE FROM menu_items WHERE id = $1', [item])]);
        expect([200, 404]).toContain(res.status);
        const dangling = await t.pool.query(
          'SELECT 1 FROM lot_surprise_items s LEFT JOIN menu_items m ON m.id = s.menu_item_id WHERE m.id IS NULL',
        );
        expect(dangling.rowCount).toBe(0);
        expect((await stored(lot.id))?.items).toEqual([m1]);
      }
    });

    it('two edits with different items serialise on the lot: one whole set wins (TC-13.7)', async () => {
      for (let run = 0; run < 20; run += 1) {
        const lot = await create();
        const results = await Promise.all([patch(lot, { menu_item_ids: [m1, m3] }), patch(lot, { menu_item_ids: [m2, m3] })]);
        expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
        const row = await stored(lot.id);
        const winner = results.find((r) => r.status === 200)?.body as Lot;
        expect(row?.items).toEqual([...winner.menu_item_ids].sort());
        expect(row?.allergens).toEqual(winner.allergens);
      }
    });
  });
});
