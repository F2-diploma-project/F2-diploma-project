import { randomUUID } from 'node:crypto';
import { createApiKey } from '../src/cli/api-key-setup';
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

  beforeAll(async () => {
    t = await createTestApp();
  });

  afterAll(async () => {
    await t.close();
  });

  beforeEach(async () => {
    await t.reset();
    const venueId = await t.createVenue({ name: 'Пекарня «Жито»' });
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

  it('rejects a key that is not a uuid', async () => {
    const { code } = await buy();

    await redeem(cashierToken, { confirmation_code: code, client_action_id: 'not-a-uuid' }).expect(400);
  });
});
