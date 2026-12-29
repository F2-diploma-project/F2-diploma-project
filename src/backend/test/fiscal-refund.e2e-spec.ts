import { randomUUID } from 'node:crypto';
import { createApiKey } from '../src/cli/api-key-setup';
import { SecretCipher } from '../src/common/secret-cipher';
import { fiscalRepository } from '../src/fiscal/fiscal.repository';
import { waitFor } from './support/pos-stock';
import { createTestApp, TestApp } from './support/test-app';
import { createTestWorker, TestWorker } from './support/test-worker';

const HOUR = 60 * 60 * 1000;

interface ReceiptRow {
  id: string;
  kind: string;
  status: string;
  error_code: string | null;
  related_receipt_id: string | null;
}

/** «Оформити повернення» (UC-7, UC-8, D5): the order becomes refunded and gets a refund receipt when needed. */
describe('refunds: POST /v1/venue/orders/:orderId/refund', () => {
  let t: TestApp;
  let worker: TestWorker;
  let venueId: string;
  let adminToken: string;
  let cashierToken: string;
  let apiKey: string;
  let lotId: string;
  const cipher = SecretCipher.fromBase64(process.env.FISCAL_KEY_ENCRYPTION_KEY ?? '');

  beforeAll(async () => {
    t = await createTestApp();
    worker = await createTestWorker({ recognize: () => Promise.reject(new Error('Vision is not used by fiscal tests')) });
  });

  afterAll(async () => {
    await worker.close();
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
        quantity: 5,
        pickup_from: new Date(Date.now() - HOUR).toISOString(),
        pickup_to: new Date(Date.now() + 2 * HOUR).toISOString(),
      })
      .expect(201);
    lotId = (created.body as { id: string }).id;
    await t.http().post(`/v1/venue/lots/${lotId}/publish`).set('Authorization', `Bearer ${adminToken}`).expect(200);
  });

  function connect(enabled = true): Promise<void> {
    return fiscalRepository.saveConnection(t.pool, cipher, { venueId, provider: 'fake', licenseKey: 'test-license-key-0001', pinCode: '1234', enabled });
  }

  async function buy(): Promise<string> {
    const orderId = randomUUID();
    await t
      .http()
      .post('/v1/orders')
      .set('X-API-Key', apiKey)
      .send({ order_id: orderId, lot_id: lotId, quantity: 2, unit_price_minor: 2700, currency: 'UAH', purchased_at: new Date().toISOString() })
      .expect(201);
    return orderId;
  }

  async function receipts(orderId: string): Promise<ReceiptRow[]> {
    const result = await t.pool.query<ReceiptRow>(
      `SELECT id, kind, status, error_code, related_receipt_id FROM fiscal_receipts WHERE order_id = $1 ORDER BY kind DESC`,
      [orderId],
    );
    return result.rows;
  }

  const issuedSale = async (orderId: string): Promise<ReceiptRow> =>
    waitFor(async () => (await receipts(orderId)).find((r) => r.kind === 'sale' && r.status === 'issued'), 'the issued sale receipt');

  const refund = (orderId: string, token = adminToken) =>
    t.http().post(`/v1/venue/orders/${orderId}/refund`).set('Authorization', `Bearer ${token}`);

  async function lotQuantity(): Promise<number> {
    const result = await t.pool.query<{ quantity: number }>('SELECT quantity FROM lots WHERE id = $1', [lotId]);
    return result.rows[0]?.quantity ?? -1;
  }

  it('refunds an order with an issued receipt and issues the refund receipt (TC-7.1, TC-8.1)', async () => {
    await connect();
    const orderId = await buy();
    const sale = await issuedSale(orderId);
    const before = await lotQuantity();

    const body = (await refund(orderId).expect(200)).body as { status: string; refunded_at: string | null; fiscal_receipt: unknown };
    expect(body).toMatchObject({ status: 'refunded', refunded_at: expect.any(String) as unknown });

    const refundReceipt = await waitFor(async () => (await receipts(orderId)).find((r) => r.kind === 'refund' && r.status === 'issued'), 'the refund receipt');
    expect(refundReceipt.related_receipt_id).toBe(sale.id);
    expect(await lotQuantity()).toBe(before);
    const order = (await t.http().get(`/v1/venue/orders/${orderId}`).set('Authorization', `Bearer ${adminToken}`).expect(200)).body as {
      fiscal_receipt: { status: string; refund: { status: string } | null };
    };
    expect(order.fiscal_receipt).toMatchObject({ status: 'issued', refund: { status: 'issued' } });
  });

  it('refunds once when asked several times at once (TC-7.9)', async () => {
    await connect();
    const orderId = await buy();
    await issuedSale(orderId);

    const answers = await Promise.all(Array.from({ length: 5 }, () => refund(orderId)));
    expect(answers.map((answer) => answer.status).sort()).toEqual([200, 409, 409, 409, 409]);
    expect(answers.find((answer) => answer.status === 409)?.body).toMatchObject({ code: 'ORDER_ALREADY_REFUNDED' });
    await waitFor(async () => (await receipts(orderId)).find((r) => r.kind === 'refund' && r.status === 'issued'), 'the refund receipt');
    expect((await receipts(orderId)).filter((r) => r.kind === 'refund')).toHaveLength(1);
  });

  it('cancels a sale receipt that was never sent, with no refund receipt (U1)', async () => {
    await connect();
    const orderId = await buy();
    await t.pool.query(`UPDATE fiscal_receipts SET status = 'failed', error_code = 'provider_unavailable', submitted_at = NULL WHERE order_id = $1`, [orderId]);

    await refund(orderId).expect(200);

    expect(await receipts(orderId)).toEqual([expect.objectContaining({ kind: 'sale', status: 'cancelled' })]);
  });

  it('records a failed refund receipt when receipts are off for the venue', async () => {
    await connect();
    const orderId = await buy();
    await issuedSale(orderId);
    await fiscalRepository.setEnabled(t.pool, venueId, false);

    await refund(orderId).expect(200);

    expect((await receipts(orderId)).find((r) => r.kind === 'refund')).toMatchObject({ status: 'failed', error_code: 'disabled' });
  });

  it('refunds an order of a venue without a cash register', async () => {
    const orderId = await buy();

    await refund(orderId).expect(200);

    expect(await receipts(orderId)).toEqual([]);
  });

  it('is for the admin of the venue only', async () => {
    const orderId = await buy();
    await refund(orderId, cashierToken).expect(403);
    await refund(randomUUID()).expect(404);
    await refund('not-a-uuid').expect(400);
    await t.http().post(`/v1/venue/orders/${orderId}/refund`).expect(401);

    const otherVenue = await t.createVenue({ name: 'Інший заклад' });
    await t.createStaff({ venueId: otherVenue, login: 'admin.other', role: 'admin' });
    await refund(orderId, (await t.login('admin.other')).access_token).expect(404);
  });
});
