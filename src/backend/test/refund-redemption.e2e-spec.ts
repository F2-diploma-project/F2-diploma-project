import { randomUUID } from 'node:crypto';
import { createApiKey } from '../src/cli/api-key-setup';
import { createTestApp, TestApp } from './support/test-app';

const HOUR = 60 * 60 * 1000;

/** A refunded order is never given out (UC-13, UC-14), and a refund racing a give-out always ends refunded. */
describe('refunded orders at the counter', () => {
  let t: TestApp;
  let adminToken: string;
  let cashierToken: string;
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

  const refund = (orderId: string) => t.http().post(`/v1/venue/orders/${orderId}/refund`).set('Authorization', `Bearer ${adminToken}`);
  const redeem = (code: string) =>
    t.http().post('/v1/venue/redemptions').set('Authorization', `Bearer ${cashierToken}`).send({ confirmation_code: code });

  async function statusOf(orderId: string): Promise<string> {
    const result = await t.pool.query<{ status: string }>('SELECT status::text AS status FROM orders WHERE order_id = $1', [orderId]);
    return result.rows[0]?.status ?? '';
  }

  it('refuses to give out a refunded order and shows it as refunded (TC-13.1, TC-14.1)', async () => {
    const { orderId, code } = await buy();
    await refund(orderId).expect(200);

    expect((await redeem(code).expect(409)).body).toMatchObject({ code: 'ORDER_REFUNDED' });
    const preview = (await t.http().post('/v1/venue/redemptions/lookup').set('Authorization', `Bearer ${cashierToken}`).send({ confirmation_code: code }).expect(200))
      .body as { status: string };
    expect(preview.status).toBe('refunded');
    const log = await t.pool.query('SELECT 1 FROM redemption_log WHERE order_id = $1', [orderId]);
    expect(log.rowCount).toBe(0);
  });

  it('refunds an order already given out (PRD 6.13)', async () => {
    const { orderId, code } = await buy();
    await redeem(code).expect(200);

    await refund(orderId).expect(200);

    expect(await statusOf(orderId)).toBe('refunded');
  });

  it('always ends refunded when a refund races a give-out, without a deadlock (TC-7.10)', async () => {
    for (let round = 0; round < 20; round += 1) {
      const { orderId, code } = await buy();
      const [refunded, redeemed] = await Promise.all([refund(orderId), redeem(code)]);

      expect(refunded.status).toBe(200);
      expect([200, 409]).toContain(redeemed.status);
      expect(await statusOf(orderId)).toBe('refunded');
    }
  });
});
