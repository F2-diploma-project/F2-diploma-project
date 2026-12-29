import { randomUUID } from 'node:crypto';
import { SecretCipher } from '../src/common/secret-cipher';
import { fiscalRepository } from '../src/fiscal/fiscal.repository';
import { HOUR, insertLot, insertOrder } from './support/analytics-fixtures';
import { waitFor } from './support/pos-stock';
import { createTestApp, TestApp } from './support/test-app';
import { createTestWorker, TestWorker } from './support/test-worker';

interface FiscalBody {
  status: string;
  fiscal_number: string | null;
  receipt_url: string | null;
  issued_at: string | null;
  error_code: string | null;
  refund: FiscalBody | null;
}

/** Receipt status for the admin: order details, the journal and «Спробувати ще раз» (UC-5, UC-6, UC-12). */
describe('fiscal receipt status and retry', () => {
  let t: TestApp;
  let worker: TestWorker;
  let venueId: string;
  let adminToken: string;
  let cashierToken: string;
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
    venueId = await t.createVenue({ timezone: 'Europe/Kyiv' });
    await t.createStaff({ venueId, login: 'admin.iryna', role: 'admin' });
    await t.createStaff({ venueId, login: 'cashier.olena', role: 'cashier' });
    adminToken = (await t.login('admin.iryna')).access_token;
    cashierToken = (await t.login('cashier.olena')).access_token;
    await fiscalRepository.saveConnection(t.pool, cipher, { venueId, provider: 'fake', licenseKey: 'test-license-key-0001', pinCode: '1234', enabled: true });
  });

  /** An order with a sale receipt in the given state, written straight into the tables. */
  async function orderWithReceipt(status: 'pending' | 'sending' | 'issued' | 'failed' | 'cancelled' | null): Promise<{ orderId: string; receiptId: string | null }> {
    const lotId = await insertLot(t.pool, { venueId, quantity: 3, pickupFrom: new Date(Date.now() - HOUR), pickupTo: new Date(Date.now() + 2 * HOUR) });
    const orderId = await insertOrder(t.pool, { venueId, lotId, quantity: 1, unitPriceMinor: 2700, purchasedAt: new Date(Date.now() - 60 * 1000) });
    if (status === null) return { orderId, receiptId: null };
    const result = await t.pool.query<{ id: string }>(
      `INSERT INTO fiscal_receipts (venue_id, order_id, kind, status, item_code, item_name, quantity, unit_price_minor, total_minor,
                                    fiscal_code, serial, is_test, issued_at, error_code, claimed_at)
       VALUES ($1, $2, 'sale', $3::fiscal_receipt_status, 'lot', 'Круасан з маслом', 1, 2700, 2700,
               CASE WHEN $3::text = 'issued' THEN 'TEST-0001' END, CASE WHEN $3::text = 'issued' THEN 1 END,
               CASE WHEN $3::text = 'issued' THEN true END, CASE WHEN $3::text = 'issued' THEN now() END,
               CASE WHEN $3::text = 'failed' THEN 'provider_unavailable' END, CASE WHEN $3::text = 'sending' THEN now() END)
       RETURNING id`,
      [venueId, orderId, status],
    );
    return { orderId, receiptId: result.rows[0]?.id ?? null };
  }

  const getOrder = (orderId: string, token = adminToken) =>
    t.http().get(`/v1/venue/orders/${orderId}`).set('Authorization', `Bearer ${token}`);
  const retry = (orderId: string, token = adminToken) =>
    t.http().post(`/v1/venue/orders/${orderId}/fiscal-receipt/retry`).set('Authorization', `Bearer ${token}`);

  it('shows the admin an issued receipt with a link built on the server (TC-5.1, FR-FIS-23)', async () => {
    const { orderId, receiptId } = await orderWithReceipt('issued');

    const body = (await getOrder(orderId).expect(200)).body as { fiscal_receipt: FiscalBody };
    expect(body.fiscal_receipt).toEqual({
      status: 'issued',
      fiscal_number: 'TEST-0001',
      receipt_url: `https://checkbox.test.invalid/api/v1/receipts/${receiptId ?? ''}/png`,
      issued_at: expect.any(String) as unknown,
      error_code: null,
      refund: null,
    });
  });

  it.each([
    ['sending', 'pending'],
    ['failed', 'failed'],
  ] as const)('shows a %s receipt as %s', async (stored, shown) => {
    const { orderId } = await orderWithReceipt(stored);

    const body = (await getOrder(orderId).expect(200)).body as { fiscal_receipt: FiscalBody };
    expect(body.fiscal_receipt).toMatchObject({ status: shown, fiscal_number: null, receipt_url: null });
  });

  it('shows no receipt for a cancelled one or none at all', async () => {
    for (const status of ['cancelled', null] as const) {
      const { orderId } = await orderWithReceipt(status);
      expect(((await getOrder(orderId).expect(200)).body as { fiscal_receipt: unknown }).fiscal_receipt).toBeNull();
    }
  });

  it('never shows the receipt to the cashier (TC-5.5)', async () => {
    const { orderId } = await orderWithReceipt('issued');

    expect((await getOrder(orderId, cashierToken).expect(200)).body).not.toHaveProperty('fiscal_receipt');
  });

  it('adds the receipt to the journal rows', async () => {
    const { orderId } = await orderWithReceipt('failed');
    const day = (await t.pool.query<{ d: string }>(`SELECT to_char((now() AT TIME ZONE 'Europe/Kyiv')::date, 'YYYY-MM-DD') AS d`)).rows[0]?.d ?? '';

    const journal = (await t.http().get(`/v1/venue/analytics/sales?from=${day}&to=${day}`).set('Authorization', `Bearer ${adminToken}`).expect(200)).body as {
      items: { order_id: string; fiscal_receipt: FiscalBody | null }[];
    };
    expect(journal.items).toHaveLength(1);
    expect(journal.items[0]).toMatchObject({ order_id: orderId, fiscal_receipt: { status: 'failed', error_code: 'provider_unavailable' } });
  });

  it('retries a failed receipt once even when asked twice at the same time (TC-6.7)', async () => {
    const { orderId } = await orderWithReceipt('failed');

    const answers = await Promise.all([retry(orderId), retry(orderId)]);
    expect(answers.map((answer) => answer.status).sort()).toEqual([202, 409]);
    expect(answers.find((answer) => answer.status === 409)?.body).toMatchObject({ code: 'FISCAL_RECEIPT_NOT_RETRYABLE' });
    const issued = await waitFor(async () => {
      const body = (await getOrder(orderId).expect(200)).body as { fiscal_receipt: FiscalBody };
      return body.fiscal_receipt.status === 'issued' ? body.fiscal_receipt : undefined;
    }, 'the issued receipt');
    expect(issued.fiscal_number).toMatch(/^TEST-/);
  });

  it('refuses to retry a receipt that is not failed', async () => {
    for (const status of ['issued', 'pending', 'cancelled', null] as const) {
      const { orderId } = await orderWithReceipt(status);
      expect((await retry(orderId).expect(409)).body).toMatchObject({ code: 'FISCAL_RECEIPT_NOT_RETRYABLE' });
    }
  });

  it('keeps retry to the admin of the venue', async () => {
    const { orderId } = await orderWithReceipt('failed');
    await retry(orderId, cashierToken).expect(403);
    await retry(randomUUID()).expect(404);
    await retry('not-a-uuid').expect(400);
    await t.http().post(`/v1/venue/orders/${orderId}/fiscal-receipt/retry`).expect(401);

    const otherVenue = await t.createVenue({ name: 'Інший заклад' });
    await t.createStaff({ venueId: otherVenue, login: 'admin.other', role: 'admin' });
    await retry(orderId, (await t.login('admin.other')).access_token).expect(404);
  });
});
