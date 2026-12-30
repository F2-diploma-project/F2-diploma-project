import { createTestApp, TestApp } from './support/test-app';

interface LotBody {
  id: string;
  version: number;
  closing_discount: boolean;
  closing_discount_percent: number | null;
  next_price_minor: number | null;
  next_price_at: string | null;
}

const HOUR = 60 * 60 * 1000;
const inHours = (hours: number): string => new Date(Date.now() + hours * HOUR).toISOString();

describe('Lots and «Знижка до закриття» (PRD 6, FR-CD-03/05/06)', () => {
  let t: TestApp;
  let venueId: string;
  let token: string;
  let menuItemId: string;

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
    const category = await t.pool.query<{ id: string }>(`INSERT INTO categories (venue_id, name) VALUES ($1, 'Випічка') RETURNING id`, [
      venueId,
    ]);
    const item = await t.pool.query<{ id: string }>(
      `INSERT INTO menu_items (venue_id, category_id, name, base_price_minor) VALUES ($1, $2, 'Круасан', 10000) RETURNING id`,
      [venueId, category.rows[0]?.id],
    );
    menuItemId = item.rows[0]?.id ?? '';
  });

  const bearer = (): [string, string] => ['Authorization', `Bearer ${token}`];
  const create = async (body: Record<string, unknown>): Promise<LotBody> =>
    (await t.http().post('/v1/venue/lots').set(...bearer()).send(body).expect(201)).body as LotBody;
  const reference = async (lotId: string): Promise<number | null> =>
    (await t.pool.query<{ r: number | null }>('SELECT reference_price_minor AS r FROM lots WHERE id = $1', [lotId])).rows[0]?.r ?? null;
  const plain = (overrides: Record<string, unknown> = {}) => ({
    name: 'Круасан',
    base_price_minor: 5000,
    quantity: 3,
    pickup_from: inHours(1),
    pickup_to: inHours(3),
    ...overrides,
  });

  it('keeps the menu price of a lot from the menu, the full price of a bundle, or the lot price (FR-CD-03)', async () => {
    const fromMenu = await create(plain({ menu_item_id: menuItemId }));
    const bundle = await create(
      plain({ name: 'Сет', base_price_minor: 12000, regular_price_minor: 14000, bundle_items: [{ name: 'Круасан', quantity: 1 }, { name: 'Кава', quantity: 1 }] }),
    );
    const own = await create(plain({ base_price_minor: 7000 }));

    expect(await reference(fromMenu.id)).toBe(10000);
    expect(await reference(bundle.id)).toBe(14000);
    expect(await reference(own.id)).toBe(7000);
  });

  it('rejects a full bundle price below the bundle price or on a lot from the menu; a lot outside the menu takes its own', async () => {
    const items = [{ name: 'Круасан', quantity: 1 }, { name: 'Кава', quantity: 1 }];
    await t.http().post('/v1/venue/lots').set(...bearer()).send(plain({ base_price_minor: 12000, regular_price_minor: 11000, bundle_items: items })).expect(400);
    await t.http().post('/v1/venue/lots').set(...bearer()).send(plain({ regular_price_minor: 11000, menu_item_id: menuItemId })).expect(400);
    const own = await create(plain({ regular_price_minor: 11000 }));
    expect(await reference(own.id)).toBe(11000);
  });

  it('shows the switch on by default and no step or next price while the venue has no schedule', async () => {
    const lot = await create(plain({ menu_item_id: menuItemId }));

    expect(lot).toMatchObject({ closing_discount: true, closing_discount_percent: null, next_price_minor: null, next_price_at: null });
  });

  it('lets a cashier switch the discount off and on for a lot (TC-3.1)', async () => {
    const lot = await create(plain({ menu_item_id: menuItemId }));

    const off = await t.http().patch(`/v1/venue/lots/${lot.id}`).set(...bearer()).send({ version: lot.version, closing_discount: false }).expect(200);
    expect((off.body as LotBody).closing_discount).toBe(false);
    const on = await t.http()
      .patch(`/v1/venue/lots/${lot.id}`)
      .set(...bearer())
      .send({ version: (off.body as LotBody).version, closing_discount: true })
      .expect(200);
    expect((on.body as LotBody).closing_discount).toBe(true);
  });

  it('gives a surprise no menu price and refuses its switch (TC-3.2)', async () => {
    const surprise = await create({
      is_surprise: true,
      surprise_hint: 'Випічка',
      menu_item_ids: [menuItemId],
      quantity: 2,
      pickup_from: inHours(1),
      pickup_to: inHours(3),
    });

    expect(await reference(surprise.id)).toBeNull();
    await t.http().patch(`/v1/venue/lots/${surprise.id}`).set(...bearer()).send({ version: surprise.version, closing_discount: false }).expect(400);
  });
});
