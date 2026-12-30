import { PasswordHasher } from '../src/auth/password-hasher';
import { createOperator } from '../src/platform/platform-setup';
import { HOUR, insertLot, insertOrder } from './support/analytics-fixtures';
import { createTestApp, TestApp, TokenPairBody } from './support/test-app';

const OPERATOR_PASSWORD = 'operator-secret-pass';
const UNKNOWN = '0193a0c2-0000-7000-8000-000000000000';

/** PRD 7: the operator's network routes and the owner's network routes, with isolation between networks (TC-NET-01…36). */
describe('Venue networks', () => {
  let t: TestApp;
  let operator: string;
  let podil: string;
  let pechersk: string;
  let kava: string;
  let lone: string;
  let khlib: string;
  let kavaNetwork: string;

  beforeAll(async () => {
    t = await createTestApp();
  });

  afterAll(async () => {
    await t.close();
  });

  beforeEach(async () => {
    await t.reset();
    await t.redis.flushdb();
    await createOperator(t.pool, t.app.get(PasswordHasher), { login: 'operator.ira', displayName: 'Ірина', password: OPERATOR_PASSWORD });
    operator = (await t.login('operator.ira', OPERATOR_PASSWORD)).access_token;
    podil = await t.createVenue({ name: 'Хліб — Поділ' });
    pechersk = await t.createVenue({ name: 'Хліб — Печерськ' });
    kava = await t.createVenue({ name: 'Кава — Оболонь' });
    lone = await t.createVenue({ name: 'Окремий заклад' });
    khlib = await t.createNetwork('Хліб', [podil, pechersk]);
    kavaNetwork = await t.createNetwork('Кава', [kava]);
    await t.createOwner(khlib, 'owner.khlib');
    await t.createOwner(kavaNetwork, 'owner.kava');
    await t.createStaff({ venueId: podil, login: 'admin.podil', role: 'admin' });
  });

  const bearer = (token: string): [string, string] => ['Authorization', `Bearer ${token}`];
  const asOperator = (): [string, string] => bearer(operator);

  async function sale(venueId: string, name: string, priceMinor: number, quantity: number): Promise<void> {
    const now = Date.now();
    const lotId = await insertLot(t.pool, { venueId, name, priceMinor, quantity: 1, pickupFrom: new Date(now - 2 * HOUR), pickupTo: new Date(now + 2 * HOUR) });
    await insertOrder(t.pool, { venueId, lotId, quantity, unitPriceMinor: priceMinor, purchasedAt: new Date(now - HOUR) });
  }

  describe('operator', () => {
    it('creates, lists, shows and renames a network', async () => {
      const created = await t.http().post('/v1/platform/networks').set(...asOperator()).send({ name: '  Нова мережа ' }).expect(201);
      expect(created.body).toMatchObject({ name: 'Нова мережа', version: 1, venues: [], owners: [] });
      await t.http().post('/v1/platform/networks').set(...asOperator()).send({ name: '' }).expect(400);

      const list = await t.http().get('/v1/platform/networks').set(...asOperator()).expect(200);
      const khlibItem = (list.body as { items: { id: string; venues_count: number; owners_count: number }[] }).items.find((n) => n.id === khlib);
      expect(khlibItem).toMatchObject({ venues_count: 2, owners_count: 1 });

      const detail = await t.http().get(`/v1/platform/networks/${khlib}`).set(...asOperator()).expect(200);
      expect((detail.body as { venues: { name: string }[] }).venues.map((v) => v.name)).toEqual(['Хліб — Печерськ', 'Хліб — Поділ']);
      expect(detail.body).toMatchObject({ owners: [{ login: 'owner.khlib', role: 'owner', is_active: true }] });
      await t.http().get(`/v1/platform/networks/${UNKNOWN}`).set(...asOperator()).expect(404);

      const renamed = await t.http().patch(`/v1/platform/networks/${khlib}`).set(...asOperator()).send({ name: 'Хліб і Кава', version: 1 }).expect(200);
      expect(renamed.body).toMatchObject({ name: 'Хліб і Кава', version: 2 });
      await t.http().patch(`/v1/platform/networks/${khlib}`).set(...asOperator()).send({ name: 'Ще раз', version: 1 }).expect(409);
    });

    it('adds a venue once, refuses one of another network, removes it keeping its data', async () => {
      const added = await t.http().post(`/v1/platform/networks/${khlib}/venues`).set(...asOperator()).send({ venue_id: lone }).expect(200);
      expect((added.body as { venues: unknown[]; version: number }).venues).toHaveLength(3);
      await t.http().post(`/v1/platform/networks/${khlib}/venues`).set(...asOperator()).send({ venue_id: lone }).expect(200);
      const conflict = await t.http().post(`/v1/platform/networks/${khlib}/venues`).set(...asOperator()).send({ venue_id: kava }).expect(409);
      expect(conflict.body).toMatchObject({ code: 'VENUE_IN_OTHER_NETWORK' });
      await t.http().post(`/v1/platform/networks/${khlib}/venues`).set(...asOperator()).send({ venue_id: UNKNOWN }).expect(404);

      await sale(lone, 'Багет', 3000, 1);
      const removed = await t.http().delete(`/v1/platform/networks/${khlib}/venues/${lone}`).set(...asOperator()).expect(200);
      expect((removed.body as { venues: unknown[] }).venues).toHaveLength(2);
      expect(Number((await t.pool.query<{ n: string }>('SELECT count(*) AS n FROM orders WHERE venue_id = $1', [lone])).rows[0]?.n)).toBe(1);
      await t.http().delete(`/v1/platform/networks/${khlib}/venues/${kava}`).set(...asOperator()).expect(404);

      const venues = await t.http().get('/v1/platform/venues').set(...asOperator()).expect(200);
      const byId = new Map((venues.body as { items: { id: string; network_id: string | null }[] }).items.map((v) => [v.id, v.network_id]));
      expect(byId.get(podil)).toBe(khlib);
      expect(byId.get(lone)).toBeNull();
    });

    it('adds owners, resets a password and deactivates an owner', async () => {
      const owner = await t
        .http()
        .post(`/v1/platform/networks/${khlib}/owners`)
        .set(...asOperator())
        .send({ login: 'owner.second', display_name: 'Друга власниця', password: 'second-secret-pass' })
        .expect(201);
      expect(owner.body).toMatchObject({ login: 'owner.second', role: 'owner', is_active: true });
      expect(JSON.stringify(owner.body)).not.toMatch(/password|hash/i);
      await t
        .http()
        .post(`/v1/platform/networks/${khlib}/owners`)
        .set(...asOperator())
        .send({ login: 'admin.podil', display_name: 'Хтось', password: 'second-secret-pass' })
        .expect(409);
      await t
        .http()
        .post(`/v1/platform/networks/${UNKNOWN}/owners`)
        .set(...asOperator())
        .send({ login: 'owner.third', display_name: 'Хтось', password: 'second-secret-pass' })
        .expect(404);

      const ownerId = (owner.body as { id: string }).id;
      const session = await t.login('owner.second', 'second-secret-pass');
      await t.http().post(`/v1/platform/networks/${khlib}/owners/${ownerId}/password`).set(...asOperator()).send({ password: 'brand-new-secret-pass' }).expect(204);
      await t.http().post('/v1/auth/refresh').send({ refresh_token: session.refresh_token }).expect(401);
      const fresh = await t.login('owner.second', 'brand-new-secret-pass');
      // Another network's owner is not reachable through this network.
      await t.http().post(`/v1/platform/networks/${kavaNetwork}/owners/${ownerId}/deactivate`).set(...asOperator()).expect(404);

      const off = await t.http().post(`/v1/platform/networks/${khlib}/owners/${ownerId}/deactivate`).set(...asOperator()).expect(200);
      expect(off.body).toMatchObject({ is_active: false });
      await t.http().get('/v1/network').set(...bearer(fresh.access_token)).expect(401);
      await t.http().post('/v1/auth/login').send({ login: 'owner.second', password: 'brand-new-secret-pass' }).expect(401);
      // A venue admin password reset never reaches an owner.
      await t.http().post(`/v1/platform/venues/${podil}/admins/${ownerId}/password`).set(...asOperator()).send({ password: 'brand-new-secret-pass' }).expect(404);
    });

    it('is closed to owners and venue staff', async () => {
      const owner = await t.login('owner.khlib');
      const admin = await t.login('admin.podil');
      for (const token of [owner.access_token, admin.access_token]) {
        await t.http().get('/v1/platform/networks').set(...bearer(token)).expect(403);
        await t.http().post('/v1/platform/networks').set(...bearer(token)).send({ name: 'Моя' }).expect(403);
      }
    });
  });

  describe('owner', () => {
    let owner: TokenPairBody;

    beforeEach(async () => {
      owner = await t.login('owner.khlib');
      await sale(podil, 'Круасан', 5000, 2);
      await sale(pechersk, 'Багет', 3000, 5);
      await sale(kava, 'Капучино', 9900, 3);
      await sale(lone, 'Пиріг', 7000, 1);
    });

    it('shows their network and its points only', async () => {
      const network = await t.http().get('/v1/network').set(...bearer(owner.access_token)).expect(200);
      expect(network.body).toMatchObject({ id: khlib, name: 'Хліб' });
      expect((network.body as { venues: { id: string }[] }).venues.map((v) => v.id).sort()).toEqual([podil, pechersk].sort());
    });

    it('sums the network and compares its points, most revenue first; never another network', async () => {
      await t.pool.query('UPDATE venues SET suspended_at = now() WHERE id = $1', [pechersk]);
      const summary = await t.http().get('/v1/network/analytics/summary?period=week').set(...bearer(owner.access_token)).expect(200);
      expect(summary.body).toMatchObject({
        period: 'week',
        recovered_revenue_minor: 25_000,
        saved_items_count: 7,
        cached: false,
        venues: [
          { venue_id: pechersk, status: 'suspended', recovered_revenue_minor: 15_000, saved_items_count: 5 },
          { venue_id: podil, status: 'active', recovered_revenue_minor: 10_000, saved_items_count: 2 },
        ],
      });
      const again = await t.http().get('/v1/network/analytics/summary?period=week').set(...bearer(owner.access_token)).expect(200);
      expect(again.body).toMatchObject({ cached: true, recovered_revenue_minor: 25_000 });

      // The other network's owner gets their own figures, not this cache.
      const other = await t.login('owner.kava');
      const kavaSummary = await t.http().get('/v1/network/analytics/summary?period=week').set(...bearer(other.access_token)).expect(200);
      expect(kavaSummary.body).toMatchObject({ recovered_revenue_minor: 29_700, venues: [{ venue_id: kava }] });

      // A point leaving the network leaves the cached figures at once.
      await t.http().delete(`/v1/platform/networks/${khlib}/venues/${pechersk}`).set(...asOperator()).expect(200);
      const after = await t.http().get('/v1/network/analytics/summary?period=week').set(...bearer(owner.access_token)).expect(200);
      expect(after.body).toMatchObject({ cached: false, recovered_revenue_minor: 10_000 });
      await t.http().get('/v1/network/analytics/summary?period=year').set(...bearer(owner.access_token)).expect(400);
    });

    it('lists every sale of the network with its point, filters by point, refuses a foreign point', async () => {
      const today = new Date().toISOString().slice(0, 10);
      const yesterday = new Date(Date.now() - 24 * HOUR).toISOString().slice(0, 10);
      const range = `from=${yesterday}&to=${today}`;
      const journal = await t.http().get(`/v1/network/analytics/sales?${range}`).set(...bearer(owner.access_token)).expect(200);
      const body = journal.body as { totals: { orders_count: number; revenue_minor: number }; items: { venue_id: string; venue_name: string; lot_name: string }[] };
      expect(body.totals).toMatchObject({ orders_count: 2, revenue_minor: 25_000 });
      expect(body.items.map((i) => i.venue_name).sort()).toEqual(['Хліб — Печерськ', 'Хліб — Поділ']);

      const one = await t.http().get(`/v1/network/analytics/sales?${range}&venue_id=${podil}`).set(...bearer(owner.access_token)).expect(200);
      expect((one.body as typeof body).items).toEqual([expect.objectContaining({ venue_id: podil, lot_name: 'Круасан' })]);

      const firstPage = await t.http().get(`/v1/network/analytics/sales?${range}&limit=1`).set(...bearer(owner.access_token)).expect(200);
      const cursor = (firstPage.body as { next_cursor: string }).next_cursor;
      const secondPage = await t.http().get(`/v1/network/analytics/sales?${range}&limit=1&cursor=${cursor}`).set(...bearer(owner.access_token)).expect(200);
      expect((secondPage.body as typeof body).items).toHaveLength(1);
      expect((secondPage.body as typeof body).items[0]?.venue_id).not.toBe((firstPage.body as typeof body).items[0]?.venue_id);

      await t.http().get(`/v1/network/analytics/sales?${range}&venue_id=${kava}`).set(...bearer(owner.access_token)).expect(404);
      await t.http().get(`/v1/network/analytics/sales?${range}&venue_id=${lone}`).set(...bearer(owner.access_token)).expect(404);
      await t.http().get(`/v1/network/analytics/sales?from=2026-01-01&to=2026-03-01`).set(...bearer(owner.access_token)).expect(400);
    });

    it('exports one CSV of the network with the point first', async () => {
      const ended = new Date(Date.now() - 60_000);
      await insertLot(t.pool, { venueId: podil, name: 'Бублик', priceMinor: 2000, quantity: 3, pickupFrom: new Date(ended.getTime() - HOUR), pickupTo: ended });
      const today = new Date().toISOString().slice(0, 10);
      const yesterday = new Date(Date.now() - 24 * HOUR).toISOString().slice(0, 10);
      const response = await t.http().get(`/v1/network/analytics/export?from=${yesterday}&to=${today}`).set(...bearer(owner.access_token)).expect(200);
      expect(response.headers['content-disposition']).toBe(`attachment; filename="network-sales-${yesterday}-${today}.csv"`);
      const csv = response.text;
      expect(csv.split('\r\n')[0]).toBe('﻿Точка;Дата;Час;Тип;Позиція;Кількість;Ціна, ₴;Сума, ₴;Видано;Сюрприз');
      expect(csv).toContain('Хліб — Поділ;');
      expect(csv).toContain('Хліб — Печерськ;');
      expect(csv).not.toContain('Капучино');
      expect(csv).not.toContain('Пиріг');
      expect(csv).toContain(';Не продано;Бублик;3;20,00;60,00;;ні');
    });

    it('copies the closing discount from one point to every other, suspended ones too', async () => {
      await t.pool.query('UPDATE venues SET suspended_at = now() WHERE id = $1', [pechersk]);
      const inPodil = (await t.http().post('/v1/auth/switch-venue').set(...bearer(owner.access_token)).send({ refresh_token: owner.refresh_token, venue_id: podil }).expect(200)).body as TokenPairBody;
      await t
        .http()
        .put('/v1/venue/closing-discount')
        .set(...bearer(inPodil.access_token))
        .send({ enabled: true, steps: [{ starts_at: '20:00', percent: 30 }, { starts_at: '21:00', percent: 50 }] })
        .expect(200);

      const rules = await t.http().get('/v1/network/closing-discount').set(...bearer(owner.access_token)).expect(200);
      const items = (rules.body as { items: { venue_id: string; rule: { enabled: boolean } }[] }).items;
      expect(items).toHaveLength(2);
      expect(items.find((i) => i.venue_id === podil)?.rule.enabled).toBe(true);

      // The network routes work in either mode.
      const copied = await t.http().post('/v1/network/closing-discount/copy').set(...bearer(inPodil.access_token)).send({ from_venue_id: podil }).expect(200);
      expect(copied.body).toMatchObject({ updated_venues_count: 1, rule: { enabled: true, steps: [{ starts_at: '20:00', percent: 30 }, { starts_at: '21:00', percent: 50 }] } });
      const steps = await t.pool.query<{ venue_id: string }>('SELECT venue_id FROM closing_discount_steps');
      expect(steps.rows.filter((r) => r.venue_id === pechersk)).toHaveLength(2);
      expect(steps.rows.filter((r) => r.venue_id === kava || r.venue_id === lone)).toHaveLength(0);

      await t.http().post('/v1/network/closing-discount/copy').set(...bearer(inPodil.access_token)).send({ from_venue_id: kava }).expect(404);
      await t.http().post('/v1/network/closing-discount/copy').set(...bearer(inPodil.access_token)).send({ from_venue_id: 'nope' }).expect(400);
    });

    it('is closed to venue staff and the operator', async () => {
      const admin = await t.login('admin.podil');
      for (const token of [admin.access_token, operator]) {
        await t.http().get('/v1/network').set(...bearer(token)).expect(403);
        await t.http().get('/v1/network/analytics/summary?period=week').set(...bearer(token)).expect(403);
        await t.http().post('/v1/network/closing-discount/copy').set(...bearer(token)).send({ from_venue_id: podil }).expect(403);
      }
      await t.http().get('/v1/network').expect(401);
    });
  });
});
