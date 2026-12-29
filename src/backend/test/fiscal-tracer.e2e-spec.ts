import { randomUUID } from 'node:crypto';
import { createApiKey } from '../src/cli/api-key-setup';
import { SecretCipher } from '../src/common/secret-cipher';
import { fiscalRepository } from '../src/fiscal/fiscal.repository';
import { waitFor } from './support/pos-stock';
import { createTestApp, TestApp } from './support/test-app';
import { createTestWorker, TestWorker } from './support/test-worker';

const HOUR = 60 * 60 * 1000;

interface ReceiptRow {
  kind: string;
  status: string;
  fiscal_code: string | null;
  issued_at: Date | null;
  quantity: number;
  unit_price_minor: number;
  total_minor: number;
  item_name: string;
  is_test: boolean | null;
}

/** The tracer of PRD 6: a confirmed purchase gets a sale receipt from the (fake) ПРРО through the queue (UC-4). */
describe('fiscal receipts tracer: order → queue → Worker → issued receipt', () => {
  let t: TestApp;
  let worker: TestWorker;
  let venueId: string;
  let token: string;
  let apiKey: string;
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
    token = (await t.login('admin.iryna')).access_token;
    apiKey = (await createApiKey(t.pool, 'b2c-module')).key;
  });

  async function activeLot(): Promise<string> {
    const created = await t
      .http()
      .post('/v1/venue/lots')
      .set('Authorization', `Bearer ${token}`)
      .send({
        name: 'Круасан з маслом',
        base_price_minor: 4500,
        quantity: 5,
        pickup_from: new Date(Date.now() - HOUR).toISOString(),
        pickup_to: new Date(Date.now() + 2 * HOUR).toISOString(),
      })
      .expect(201);
    const id = (created.body as { id: string }).id;
    await t.http().post(`/v1/venue/lots/${id}/publish`).set('Authorization', `Bearer ${token}`).expect(200);
    return id;
  }

  async function buy(): Promise<{ orderId: string; body: unknown }> {
    const orderId = randomUUID();
    const response = await t
      .http()
      .post('/v1/orders')
      .set('X-API-Key', apiKey)
      .send({
        order_id: orderId,
        lot_id: await activeLot(),
        quantity: 2,
        unit_price_minor: 2700,
        currency: 'UAH',
        purchased_at: new Date().toISOString(),
      })
      .expect(201);
    return { orderId, body: response.body };
  }

  async function receiptsOf(orderId: string): Promise<ReceiptRow[]> {
    const result = await t.pool.query<ReceiptRow>(
      `SELECT kind, status, fiscal_code, issued_at, quantity, unit_price_minor, total_minor, item_name, is_test
       FROM fiscal_receipts WHERE order_id = $1`,
      [orderId],
    );
    return result.rows;
  }

  function connect(enabled = true): Promise<void> {
    return fiscalRepository.saveConnection(t.pool, cipher, {
      venueId,
      provider: 'fake',
      licenseKey: 'test-license-key-0001',
      pinCode: '1234',
      enabled,
    });
  }

  it('issues the sale receipt of a confirmed purchase, and the confirmation body stays as before (TC-4.1, AC-FIS-03)', async () => {
    await connect();
    const { orderId, body } = await buy();

    expect(body).not.toHaveProperty('fiscal_receipt');
    const issued = await waitFor(async () => {
      const rows = await receiptsOf(orderId);
      return rows.find((row) => row.status === 'issued');
    }, 'the issued sale receipt');

    expect(await receiptsOf(orderId)).toHaveLength(1);
    expect(issued).toMatchObject({ kind: 'sale', quantity: 2, unit_price_minor: 2700, total_minor: 5400, item_name: 'Круасан з маслом', is_test: true });
    expect(issued.fiscal_code).toEqual(expect.any(String));
    expect(issued.issued_at).toBeInstanceOf(Date);
  });

  it('creates no receipt when the venue has no cash register (TC-4.4)', async () => {
    const { orderId } = await buy();

    expect(await receiptsOf(orderId)).toEqual([]);
  });

  it('creates no receipt when the venue turned receipts off (TC-2.5)', async () => {
    await connect(false);
    const { orderId } = await buy();

    expect(await receiptsOf(orderId)).toEqual([]);
  });

  it('keeps the cash register keys encrypted at rest (NFR-FIS-02)', async () => {
    await connect();
    const stored = await t.pool.query<{ license_key_ciphertext: Buffer; pin_ciphertext: Buffer }>(
      'SELECT license_key_ciphertext, pin_ciphertext FROM fiscal_connections WHERE venue_id = $1',
      [venueId],
    );
    const row = stored.rows[0];

    expect(row?.license_key_ciphertext.toString('utf8')).not.toContain('test-license-key-0001');
    expect(row?.pin_ciphertext.toString('utf8')).not.toContain('1234');
  });
});
