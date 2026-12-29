import { randomUUID } from 'node:crypto';
import { createApiKey } from '../src/cli/api-key-setup';
import { SecretCipher } from '../src/common/secret-cipher';
import { fiscalRepository } from '../src/fiscal/fiscal.repository';
import { FISCAL_SETTINGS, type FiscalSettings } from '../src/fiscal/fiscal.tokens';
import { waitFor } from './support/pos-stock';
import { createTestApp, TestApp } from './support/test-app';
import { createTestWorker, TestWorker } from './support/test-worker';

const HOUR = 60 * 60 * 1000;

interface QrBody {
  status: string;
  fiscal_receipt: {
    status: string;
    fiscal_number: string | null;
    receipt_url: string | null;
    issued_at: string | null;
    refund: { status: string; fiscal_number: string | null } | null;
  } | null;
}

/** What the buyer's app sees (contracts/b2c-contract.yaml, UC-10), and the system with receipts switched off. */
describe('fiscal receipt for the buyer: GET /v1/orders/{orderId}/qr', () => {
  let t: TestApp;
  let worker: TestWorker;
  let settings: FiscalSettings;
  let venueId: string;
  let adminToken: string;
  let cashierToken: string;
  let apiKey: string;
  let lotId: string;
  const cipher = SecretCipher.fromBase64(process.env.FISCAL_KEY_ENCRYPTION_KEY ?? '');

  beforeAll(async () => {
    t = await createTestApp();
    worker = await createTestWorker({ recognize: () => Promise.reject(new Error('Vision is not used by fiscal tests')) });
    settings = t.app.get<FiscalSettings>(FISCAL_SETTINGS);
  });

  afterAll(async () => {
    settings.enabled = true;
    await worker.close();
    await t.close();
  });

  beforeEach(async () => {
    settings.enabled = true;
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

  const qr = async (orderId: string): Promise<QrBody> =>
    (await t.http().get(`/v1/orders/${orderId}/qr`).set('X-API-Key', apiKey).expect(200)).body as QrBody;

  it('shows the issued sale receipt and, after a refund, the refund receipt (TC-10.1, TC-10.4)', async () => {
    await fiscalRepository.saveConnection(t.pool, cipher, { venueId, provider: 'fake', licenseKey: 'test-license-key-0001', pinCode: '1234', enabled: true });
    const { orderId } = await buy();

    const issued = await waitFor(async () => {
      const body = await qr(orderId);
      return body.fiscal_receipt?.status === 'issued' ? body : undefined;
    }, 'the issued receipt');
    expect(issued.status).toBe('awaiting_pickup');
    expect(issued.fiscal_receipt).toMatchObject({ fiscal_number: expect.stringMatching(/^TEST-/) as unknown, refund: null });
    expect(issued.fiscal_receipt).not.toHaveProperty('error_code');

    await t.http().post(`/v1/venue/orders/${orderId}/refund`).set('Authorization', `Bearer ${adminToken}`).expect(200);
    const refunded = await waitFor(async () => {
      const body = await qr(orderId);
      return body.fiscal_receipt?.refund?.status === 'issued' ? body : undefined;
    }, 'the refund receipt');
    expect(refunded.status).toBe('refunded');
  });

  it('shows a failed receipt as still being made, and no receipt without a cash register (TC-10.2, TC-10.3)', async () => {
    await fiscalRepository.saveConnection(t.pool, cipher, { venueId, provider: 'fake', licenseKey: 'test-license-key-0001', pinCode: '1234', enabled: true });
    const { orderId } = await buy();
    await t.pool.query(`UPDATE fiscal_receipts SET status = 'failed', error_code = 'provider_unavailable' WHERE order_id = $1`, [orderId]);
    expect((await qr(orderId)).fiscal_receipt).toMatchObject({ status: 'pending', fiscal_number: null, receipt_url: null });

    await fiscalRepository.deleteConnection(t.pool, venueId);
    const other = await buy();
    expect((await qr(other.orderId)).fiscal_receipt).toBeNull();
  });

  it('works end to end with the module switched off: buy, give out, refund, journal (FR-FIS-18)', async () => {
    settings.enabled = false;
    await fiscalRepository.saveConnection(t.pool, cipher, { venueId, provider: 'fake', licenseKey: 'test-license-key-0001', pinCode: '1234', enabled: true });
    const { orderId, code } = await buy();

    expect((await qr(orderId)).fiscal_receipt).toBeNull();
    await t.http().post('/v1/venue/redemptions').set('Authorization', `Bearer ${cashierToken}`).send({ confirmation_code: code }).expect(200);
    await t.http().post(`/v1/venue/orders/${orderId}/refund`).set('Authorization', `Bearer ${adminToken}`).expect(200);
    const order = (await t.http().get(`/v1/venue/orders/${orderId}`).set('Authorization', `Bearer ${adminToken}`).expect(200)).body as { fiscal_receipt: unknown };
    expect(order.fiscal_receipt).toBeNull();
    await t.http().get('/v1/venue/fiscal-connection').set('Authorization', `Bearer ${adminToken}`).expect(404);
    const receipts = await t.pool.query('SELECT 1 FROM fiscal_receipts WHERE order_id = $1', [orderId]);
    expect(receipts.rowCount).toBe(0);
  });
});
