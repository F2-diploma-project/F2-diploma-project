import { randomUUID } from 'node:crypto';
import { createApiKey } from '../src/cli/api-key-setup';
import { deriveOrderSecrets } from '../src/orders/order-secrets';
import { createTestApp, TestApp } from './support/test-app';

const HOUR = 60 * 60 * 1000;

/** PRD 8 (offline mode): a give-out carries the app's action key, so a resent action is counted once. */
describe('idempotent give-out (client_action_id)', () => {
  let t: TestApp;
  let adminToken: string;
  let cashierToken: string;
  let otherCashierToken: string;
  let apiKey: string;
  let lotId: string;
  let venueId: string;

  beforeAll(async () => {
    t = await createTestApp();
  });

  afterAll(async () => {
    await t.close();
  });

  beforeEach(async () => {
    await t.reset();
    venueId = await t.createVenue({ name: 'Пекарня «Жито»' });
    await t.createStaff({ venueId, login: 'admin.iryna', role: 'admin' });
    await t.createStaff({ venueId, login: 'cashier.olena', role: 'cashier' });
    await t.createStaff({ venueId, login: 'cashier.taras', role: 'cashier' });
    adminToken = (await t.login('admin.iryna')).access_token;
    cashierToken = (await t.login('cashier.olena')).access_token;
    otherCashierToken = (await t.login('cashier.taras')).access_token;
    apiKey = (await createApiKey(t.pool, 'b2c-module')).key;
    const created = await t
      .http()
      .post('/v1/venue/lots')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        name: 'Круасан з маслом',
        base_price_minor: 4500,
        quantity: 50,
        pickup_from: new Date(Date.now() - HOUR).toISOString(),
        pickup_to: new Date(Date.now() + 2 * HOUR).toISOString(),
      })
      .expect(201);
    lotId = (created.body as { id: string }).id;
    await t.http().post(`/v1/venue/lots/${lotId}/publish`).set('Authorization', `Bearer ${adminToken}`).expect(200);
  });

  async function buy(): Promise<{ orderId: string; code: string }> {
    const orderId = randomUUID();
    const response = await t
      .http()
      .post('/v1/orders')
      .set('X-API-Key', apiKey)
      .send({ order_id: orderId, lot_id: lotId, quantity: 1, unit_price_minor: 2700, currency: 'UAH', purchased_at: new Date().toISOString() })
      .expect(201);
    return { orderId, code: (response.body as { confirmation_code: string }).confirmation_code };
  }

  const redeem = (token: string, body: Record<string, unknown>) =>
    t.http().post('/v1/venue/redemptions').set('Authorization', `Bearer ${token}`).send(body);

  async function logRows(orderId: string): Promise<{ client_action_id: string | null; offline: boolean; received_at: Date; redeemed_at: Date }[]> {
    const result = await t.pool.query<{ client_action_id: string | null; offline: boolean; received_at: Date; redeemed_at: Date }>(
      'SELECT client_action_id, offline, received_at, redeemed_at FROM redemption_log WHERE order_id = $1',
      [orderId],
    );
    return result.rows;
  }

  it('records the action key of an online give-out (TC-12.1)', async () => {
    const { orderId, code } = await buy();
    const key = randomUUID();

    await redeem(cashierToken, { confirmation_code: code, client_action_id: key }).expect(200);

    const rows = await logRows(orderId);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ client_action_id: key, offline: false });
    expect(rows[0]?.received_at.getTime()).toBe(rows[0]?.redeemed_at.getTime());
  });

  it('still gives out by the old request form without a key (TC-12.2)', async () => {
    const { orderId, code } = await buy();

    await redeem(cashierToken, { confirmation_code: code }).expect(200);

    expect(await logRows(orderId)).toEqual([expect.objectContaining({ client_action_id: null, offline: false })]);
  });

  it('answers a resent action with the same body and keeps one record (TC-12.1, UC-12)', async () => {
    const { orderId, code } = await buy();
    const key = randomUUID();

    const first = await redeem(cashierToken, { confirmation_code: code, client_action_id: key }).expect(200);
    const again = await redeem(cashierToken, { confirmation_code: code, client_action_id: key }).expect(200);

    expect(again.body).toEqual(first.body);
    expect(await logRows(orderId)).toHaveLength(1);
  });

  it('answers a resent action the same after a refund and after the pickup window (TC-12.10)', async () => {
    const { orderId, code } = await buy();
    const key = randomUUID();
    const first = await redeem(cashierToken, { confirmation_code: code, client_action_id: key }).expect(200);
    await t.http().post(`/v1/venue/orders/${orderId}/refund`).set('Authorization', `Bearer ${adminToken}`).expect(200);
    await t.pool.query("UPDATE lots SET pickup_to = now() - interval '1 minute', pickup_from = now() - interval '2 hours' WHERE id = $1", [lotId]);

    const again = await redeem(cashierToken, { confirmation_code: code, client_action_id: key }).expect(200);

    expect(again.body).toEqual(first.body);
  });

  it('refuses another employee reusing the key, without the order data (UC-12-E1)', async () => {
    const { code } = await buy();
    const key = randomUUID();
    await redeem(cashierToken, { confirmation_code: code, client_action_id: key }).expect(200);

    const reused = await redeem(otherCashierToken, { confirmation_code: code, client_action_id: key }).expect(409);

    expect(reused.body).toMatchObject({ code: 'IDEMPOTENCY_KEY_REUSED' });
    expect(reused.body).not.toHaveProperty('details');
  });

  it('refuses the key of one order sent for another order (UC-12-E1)', async () => {
    const first = await buy();
    const second = await buy();
    const key = randomUUID();
    await redeem(cashierToken, { confirmation_code: first.code, client_action_id: key }).expect(200);

    const reused = await redeem(cashierToken, { confirmation_code: second.code, client_action_id: key }).expect(409);

    expect(reused.body).toMatchObject({ code: 'IDEMPOTENCY_KEY_REUSED' });
    expect(await logRows(second.orderId)).toHaveLength(0);
  });

  it('tells a second action on a given-out order that another action counted (TC-12.4)', async () => {
    const { code } = await buy();
    await redeem(cashierToken, { confirmation_code: code, client_action_id: randomUUID() }).expect(200);

    const withOtherKey = await redeem(otherCashierToken, { confirmation_code: code, client_action_id: randomUUID() }).expect(409);
    const withoutKey = await redeem(otherCashierToken, { confirmation_code: code }).expect(409);

    for (const response of [withOtherKey, withoutKey]) {
      expect(response.body).toMatchObject({ code: 'TOKEN_ALREADY_USED', details: { by_this_action: false } });
    }
  });

  it('gives out only the order the cashier saw: another order id answers like an unknown code (TC-3.9, UC-12-E3)', async () => {
    const first = await buy();
    const second = await buy();

    const wrong = await redeem(cashierToken, { confirmation_code: second.code, order_id: first.orderId, client_action_id: randomUUID() }).expect(404);
    const unknown = await redeem(cashierToken, { confirmation_code: 'ZZZ-999' }).expect(404);

    expect(wrong.body).toEqual(unknown.body);
    expect(await logRows(first.orderId)).toHaveLength(0);
    expect(await logRows(second.orderId)).toHaveLength(0);
  });

  it('counts a code naming another order as a missed attempt (TC-3.9)', async () => {
    const first = await buy();
    const second = await buy();

    // 10 misses a minute are allowed; this many wrong-order requests exhaust them.
    for (let i = 0; i < 10; i += 1) {
      await redeem(cashierToken, { confirmation_code: second.code, order_id: first.orderId }).expect(404);
    }

    await redeem(cashierToken, { confirmation_code: second.code, order_id: second.orderId }).expect(429);
  });

  it('gives out with the matching order id (TC-12.1)', async () => {
    const { orderId, code } = await buy();

    await redeem(cashierToken, { confirmation_code: code, order_id: orderId, client_action_id: randomUUID() }).expect(200);

    expect(await logRows(orderId)).toHaveLength(1);
  });

  it('answers two simultaneous copies of one action with 200 each and keeps one record (TC-6.20)', async () => {
    const { orderId, code } = await buy();
    const key = randomUUID();
    const body = { confirmation_code: code, order_id: orderId, client_action_id: key };

    const [a, b] = await Promise.all([redeem(cashierToken, body), redeem(cashierToken, body)]);

    expect([a.status, b.status]).toEqual([200, 200]);
    expect(a.body).toEqual(b.body);
    expect(await logRows(orderId)).toHaveLength(1);
  });

  it('answers simultaneous use of one key on two orders with one 200 and one 409 (TC-6.21)', async () => {
    const first = await buy();
    const second = await buy();
    const key = randomUUID();

    const responses = await Promise.all([
      redeem(cashierToken, { confirmation_code: first.code, order_id: first.orderId, client_action_id: key }),
      redeem(cashierToken, { confirmation_code: second.code, order_id: second.orderId, client_action_id: key }),
    ]);

    expect(responses.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(responses.find((r) => r.status === 409)?.body).toMatchObject({ code: 'IDEMPOTENCY_KEY_REUSED' });
    const records = (await logRows(first.orderId)).length + (await logRows(second.orderId)).length;
    expect(records).toBe(1);
  });

  it('stops typed codes for the whole venue after 30 misses an hour, while QR still works (NFR-8.8)', async () => {
    const { orderId } = await buy();
    const secrets = await t.pool.query<{ code: string }>('SELECT confirmation_code AS code FROM orders WHERE order_id = $1', [orderId]);
    const tokens: string[] = [];
    for (const login of ['cashier.a', 'cashier.b', 'cashier.c', 'cashier.d']) {
      await t.createStaff({ venueId, login, role: 'cashier' });
      tokens.push((await t.login(login)).access_token);
    }
    // Three cashiers, 10 misses each: every one stays within the per-employee limit.
    for (const token of tokens.slice(0, 3)) {
      for (let i = 0; i < 10; i += 1) await redeem(token, { confirmation_code: 'ZZZ-999' }).expect(404);
    }

    const fourth = tokens[3] ?? '';
    await redeem(fourth, { confirmation_code: secrets.rows[0]?.code }).expect(429);
    const { token } = deriveOrderSecrets(process.env.QR_TOKEN_SECRET ?? '', orderId);
    await redeem(fourth, { token, order_id: orderId }).expect(200);
  });

  it('rejects a key that is not a uuid', async () => {
    const { code } = await buy();

    await redeem(cashierToken, { confirmation_code: code, client_action_id: 'not-a-uuid' }).expect(400);
  });
});

/** PRD 8 (FR-8.19–8.21): a give-out recorded on the phone without a connection, sent later. */
describe('offline give-out (handed_over_at)', () => {
  let t: TestApp;
  let adminToken: string;
  let cashierToken: string;
  let apiKey: string;
  let lotId: string;
  let venueId: string;

  beforeAll(async () => {
    t = await createTestApp();
  });

  afterAll(async () => {
    await t.close();
  });

  beforeEach(async () => {
    await t.reset();
    venueId = await t.createVenue({ name: 'Пекарня «Жито»' });
    await t.createStaff({ venueId, login: 'admin.iryna', role: 'admin' });
    await t.createStaff({ venueId, login: 'cashier.olena', role: 'cashier' });
    adminToken = (await t.login('admin.iryna')).access_token;
    cashierToken = (await t.login('cashier.olena')).access_token;
    apiKey = (await createApiKey(t.pool, 'b2c-module')).key;
    const created = await t
      .http()
      .post('/v1/venue/lots')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        name: 'Круасан з маслом',
        base_price_minor: 4500,
        quantity: 50,
        pickup_from: new Date(Date.now() - HOUR).toISOString(),
        pickup_to: new Date(Date.now() + 2 * HOUR).toISOString(),
      })
      .expect(201);
    lotId = (created.body as { id: string }).id;
    await t.http().post(`/v1/venue/lots/${lotId}/publish`).set('Authorization', `Bearer ${adminToken}`).expect(200);
  });

  async function buy(): Promise<{ orderId: string; code: string }> {
    const orderId = randomUUID();
    const response = await t
      .http()
      .post('/v1/orders')
      .set('X-API-Key', apiKey)
      .send({ order_id: orderId, lot_id: lotId, quantity: 1, unit_price_minor: 2700, currency: 'UAH', purchased_at: new Date().toISOString() })
      .expect(201);
    return { orderId, code: (response.body as { confirmation_code: string }).confirmation_code };
  }

  /** The order was bought `hours` ago, so a hand-over that long ago is possible. */
  async function boughtAgo(orderId: string, hours: number): Promise<void> {
    await t.pool.query(`UPDATE orders SET purchased_at = now() - make_interval(hours => $2) WHERE order_id = $1`, [orderId, hours]);
  }

  const offline = (order: { orderId: string; code: string }, handedOverAt: Date, extra: Record<string, unknown> = {}) =>
    t
      .http()
      .post('/v1/venue/redemptions')
      .set('Authorization', `Bearer ${cashierToken}`)
      .send({ confirmation_code: order.code, order_id: order.orderId, client_action_id: randomUUID(), offline: true, handed_over_at: handedOverAt.toISOString(), ...extra });

  async function record(orderId: string): Promise<{ offline: boolean; redeemed_at: Date; received_at: Date; used_at: Date; late: boolean }> {
    const result = await t.pool.query<{ offline: boolean; redeemed_at: Date; received_at: Date; used_at: Date; late: boolean }>(
      `SELECT r.offline, r.redeemed_at, r.received_at, q.used_at, r.late
       FROM redemption_log r JOIN qr_tokens q ON q.order_id = r.order_id WHERE r.order_id = $1`,
      [orderId],
    );
    const row = result.rows[0];
    if (!row) throw new Error('no redemption record');
    return row;
  }

  it('records the hand-over time and the arrival time separately (TC-6.2, FR-8.20)', async () => {
    const order = await buy();
    await boughtAgo(order.orderId, 1);
    const handedOverAt = new Date(Date.now() - 10 * 60_000);

    const response = await offline(order, handedOverAt).expect(200);

    const row = await record(order.orderId);
    expect(row.offline).toBe(true);
    expect(row.redeemed_at.toISOString()).toBe(handedOverAt.toISOString());
    expect(row.used_at.toISOString()).toBe(handedOverAt.toISOString());
    expect(row.received_at.getTime()).toBeGreaterThan(handedOverAt.getTime() + 9 * 60_000);
    expect(response.body).toMatchObject({ redeemed_at: handedOverAt.toISOString(), late: false });
  });

  it('accepts up to 24 hours back and refuses older or before the purchase (TC-6.15, TC-6.16)', async () => {
    const old = await buy();
    await boughtAgo(old.orderId, 30);
    await offline(old, new Date(Date.now() - 24 * HOUR - 60_000)).expect(400);
    await offline(old, new Date(Date.now() - 23 * HOUR)).expect(200);

    const fresh = await buy();
    await offline(fresh, new Date(Date.now() - 5 * 60_000)).expect(400);
  });

  it('takes a hand-over time from the future as now (TC-6.17)', async () => {
    const order = await buy();

    await offline(order, new Date(Date.now() + HOUR)).expect(200);

    const row = await record(order.orderId);
    expect(row.redeemed_at.getTime()).toBeLessThanOrEqual(row.received_at.getTime());
    expect(row.redeemed_at.getTime()).toBeLessThan(Date.now() + 60_000);
  });

  it('judges lateness by the hand-over time: on time if handed before the window ended (TC-6.6)', async () => {
    const order = await buy();
    await boughtAgo(order.orderId, 1);
    const handedOverAt = new Date(Date.now() - 10 * 60_000);
    await t.pool.query("UPDATE lots SET pickup_to = now() - interval '1 minute' WHERE id = $1", [lotId]);

    const response = await offline(order, handedOverAt).expect(200);

    expect(response.body).toMatchObject({ late: false });
  });

  it('is late from the very end of the window: refused without allow_late, recorded late with it (TC-6.5, TC-6.12, TC-6.16)', async () => {
    const order = await buy();
    await boughtAgo(order.orderId, 2);
    const end = new Date(Date.now() - 30 * 60_000);
    await t.pool.query('UPDATE lots SET pickup_to = $2, pickup_from = $2::timestamptz - interval \'1 hour\' WHERE id = $1', [lotId, end]);

    expect((await offline(order, end).expect(410)).body).toMatchObject({ code: 'TOKEN_EXPIRED' });
    const late = await offline(order, end, { allow_late: true }).expect(200);

    expect(late.body).toMatchObject({ late: true });
    expect((await record(order.orderId)).late).toBe(true);
  });

  it('needs offline: true for handed_over_at, and order_id for an offline action (TC-6.18, TC-6.19)', async () => {
    const order = await buy();
    const redeem = (body: Record<string, unknown>) =>
      t.http().post('/v1/venue/redemptions').set('Authorization', `Bearer ${cashierToken}`).send({ confirmation_code: order.code, ...body });

    await redeem({ handed_over_at: new Date().toISOString() }).expect(400);
    await redeem({ offline: true, handed_over_at: new Date().toISOString() }).expect(400);
    await redeem({ offline: true, order_id: order.orderId }).expect(400);
    // A date without a time, or a time without a zone, would be read in the server's own zone.
    await redeem({ offline: true, order_id: order.orderId, handed_over_at: new Date().toISOString().slice(0, 10) }).expect(400);
    await redeem({ offline: true, order_id: order.orderId, handed_over_at: new Date().toISOString().slice(0, 19) }).expect(400);
    await redeem({ offline: true, order_id: order.orderId, handed_over_at: '2026-13-01T10:00:00Z' }).expect(400);
    expect((await t.pool.query('SELECT 1 FROM redemption_log WHERE order_id = $1', [order.orderId])).rowCount).toBe(0);
  });

  it('drops the cached analytics of the venue when an offline give-out arrives (TC-7.1, FR-8.21)', async () => {
    const order = await buy();
    await boughtAgo(order.orderId, 1);
    await t.redis.set(`analytics:${venueId}:summary:week`, '{}');
    await t.redis.set(`analytics:${venueId}:trend:2026-12-01:2026-12-07`, '{}');
    await t.redis.set('analytics:other-venue:summary:week', '{}');

    await offline(order, new Date(Date.now() - 60_000)).expect(200);

    expect(await t.redis.exists(`analytics:${venueId}:summary:week`, `analytics:${venueId}:trend:2026-12-01:2026-12-07`)).toBe(0);
    expect(await t.redis.exists('analytics:other-venue:summary:week')).toBe(1);
  });
});
