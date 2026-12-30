import { randomUUID } from 'node:crypto';
import { createApiKey } from '../src/cli/api-key-setup';
import { SecretCipher } from '../src/common/secret-cipher';
import { FakeFiscalProvider } from '../src/fiscal/fake/fake-fiscal.provider';
import { FiscalProviderError, FiscalSessionRejectedError } from '../src/fiscal/fiscal-error-codes';
import type {
  FiscalCredentials,
  FiscalProvider,
  FiscalProviderReceipt,
  FiscalSellRequest,
  FiscalSession,
} from '../src/fiscal/fiscal-provider.port';
import { FiscalQueue } from '../src/fiscal/fiscal.queue';
import { fiscalRepository } from '../src/fiscal/fiscal.repository';
import { FiscalMaintenance } from '../src/fiscal-worker/fiscal-maintenance';
import { waitFor } from './support/pos-stock';
import { createTestApp, TestApp } from './support/test-app';
import { createTestWorker, TestWorker } from './support/test-worker';

const HOUR = 60 * 60 * 1000;
type Method = 'signIn' | 'ensureShift' | 'sell' | 'getReceipt';

/** The fake ПРРО with counted calls and scripted failures: `failures.sell = [error, …]` fails the next sell calls. */
class ScriptedProvider implements FiscalProvider {
  readonly inner = new FakeFiscalProvider();
  calls: Record<Method, number> = { signIn: 0, ensureShift: 0, sell: 0, getReceipt: 0 };
  failures: Partial<Record<Method, Error[]>> = {};
  /** sell is accepted by the provider, but the answer is lost. */
  loseSellAnswers = 0;
  /** getReceipt reports a known receipt as still being processed (Checkbox state `created`). */
  createdLookups = 0;
  sold: FiscalSellRequest[] = [];

  reset(): void {
    this.calls = { signIn: 0, ensureShift: 0, sell: 0, getReceipt: 0 };
    this.failures = {};
    this.loseSellAnswers = 0;
    this.createdLookups = 0;
    this.sold = [];
  }

  private step(method: Method): void {
    this.calls[method] += 1;
    const error = this.failures[method]?.shift();
    if (error) throw error;
  }

  signIn(credentials: FiscalCredentials): Promise<FiscalSession> {
    this.step('signIn');
    return this.inner.signIn(credentials);
  }

  ensureShift(): Promise<void> {
    this.step('ensureShift');
    return Promise.resolve();
  }

  async sell(session: FiscalSession, request: FiscalSellRequest): Promise<FiscalProviderReceipt> {
    this.step('sell');
    this.sold.push(request);
    const receipt = await this.inner.sell(session, request);
    if (this.loseSellAnswers > 0) {
      this.loseSellAnswers -= 1;
      throw new FiscalProviderError('provider_unavailable');
    }
    return receipt;
  }

  async getReceipt(session: FiscalSession, receiptId: string): Promise<FiscalProviderReceipt | null> {
    this.step('getReceipt');
    const receipt = await this.inner.getReceipt(session, receiptId);
    if (receipt && this.createdLookups > 0) {
      this.createdLookups -= 1;
      return { ...receipt, state: 'created' };
    }
    return receipt;
  }
}

interface ReceiptRow {
  id: string;
  kind: string;
  status: string;
  attempts: number;
  error_code: string | null;
  related_receipt_id: string | null;
}

const unavailable = (): Error => new FiscalProviderError('provider_unavailable');

/** The Worker side of UC-4 / UC-8: retries, idempotency, cashier session, maintenance pass (slice 3). */
describe('fiscal receipts Worker', () => {
  let t: TestApp;
  let worker: TestWorker;
  let queue: FiscalQueue;
  const provider = new ScriptedProvider();
  let venueId: string;
  let token: string;
  let apiKey: string;
  const cipher = SecretCipher.fromBase64(process.env.FISCAL_KEY_ENCRYPTION_KEY ?? '');

  beforeAll(async () => {
    t = await createTestApp();
    worker = await createTestWorker(
      { recognize: () => Promise.reject(new Error('Vision is not used by fiscal tests')) },
      undefined,
      { fiscalProvider: provider },
    );
    queue = new FiscalQueue(process.env.REDIS_URL ?? '', { backoffDelayMs: 10 });
  });

  afterAll(async () => {
    await queue.close();
    await worker.close();
    await t.close();
  });

  beforeEach(async () => {
    await t.reset();
    provider.reset();
    venueId = await t.createVenue({ name: 'Пекарня «Жито»' });
    await t.createStaff({ venueId, login: 'admin.iryna', role: 'admin' });
    token = (await t.login('admin.iryna')).access_token;
    apiKey = (await createApiKey(t.pool, 'b2c-module')).key;
  });

  /** A confirmed order with no receipt (the venue has no cash register yet), then the venue connects one. */
  async function orderWithoutReceipt(): Promise<string> {
    await fiscalRepository.deleteConnection(t.pool, venueId);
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
    const lotId = (created.body as { id: string }).id;
    await t.http().post(`/v1/venue/lots/${lotId}/publish`).set('Authorization', `Bearer ${token}`).expect(200);
    const orderId = randomUUID();
    await t
      .http()
      .post('/v1/orders')
      .set('X-API-Key', apiKey)
      .send({ order_id: orderId, lot_id: lotId, quantity: 1, unit_price_minor: 2700, currency: 'UAH', purchased_at: new Date().toISOString() })
      .expect(201);
    await fiscalRepository.saveConnection(t.pool, cipher, {
      venueId,
      provider: 'fake',
      licenseKey: 'test-license-key-0001',
      pinCode: '1234',
      enabled: true,
    });
    return orderId;
  }

  async function pendingSale(orderId: string): Promise<string> {
    const id = await fiscalRepository.insertPendingSale(t.pool, {
      venueId,
      orderId,
      line: { code: 'lot-1', name: 'Круасан з маслом', quantity: 1, unitPriceMinor: 2700, totalMinor: 2700 },
    });
    if (!id) throw new Error('no pending sale');
    return id;
  }

  async function receipts(orderId: string): Promise<ReceiptRow[]> {
    const result = await t.pool.query<ReceiptRow>(
      `SELECT id, kind, status, attempts, error_code, related_receipt_id FROM fiscal_receipts WHERE order_id = $1 ORDER BY kind DESC`,
      [orderId],
    );
    return result.rows;
  }

  function settled(orderId: string, kind = 'sale'): Promise<ReceiptRow> {
    return waitFor(async () => {
      const row = (await receipts(orderId)).find((r) => r.kind === kind);
      return row && ['issued', 'failed', 'cancelled'].includes(row.status) ? row : undefined;
    }, `the settled ${kind} receipt`);
  }

  it('retries a passing outage and sells once (TC-4.8)', async () => {
    const orderId = await orderWithoutReceipt();
    provider.failures.ensureShift = [unavailable(), unavailable()];
    await queue.enqueue(await pendingSale(orderId));

    expect(await settled(orderId)).toMatchObject({ status: 'issued', attempts: 3 });
    expect(provider.calls.sell).toBe(1);
  });

  it('fails with the fixed code after 5 attempts (TC-4.10)', async () => {
    const orderId = await orderWithoutReceipt();
    provider.failures.ensureShift = Array.from({ length: 6 }, unavailable);
    await queue.enqueue(await pendingSale(orderId));

    expect(await settled(orderId)).toMatchObject({ status: 'failed', attempts: 5, error_code: 'provider_unavailable' });
    expect(provider.calls.sell).toBe(0);
  });

  it('never repeats rejected keys and marks the connection as broken (D8)', async () => {
    const orderId = await orderWithoutReceipt();
    provider.failures.signIn = [new FiscalProviderError('credentials_rejected')];
    await queue.enqueue(await pendingSale(orderId));

    expect(await settled(orderId)).toMatchObject({ status: 'failed', attempts: 1, error_code: 'credentials_rejected' });
    expect(await fiscalRepository.findConnection(t.pool, venueId)).toMatchObject({ status: 'error', lastErrorCode: 'credentials_rejected' });
  });

  it('looks the receipt up after a lost answer instead of selling twice (TC-4.19)', async () => {
    const orderId = await orderWithoutReceipt();
    provider.loseSellAnswers = 1;
    await queue.enqueue(await pendingSale(orderId));

    expect(await settled(orderId)).toMatchObject({ status: 'issued', attempts: 2 });
    expect(provider.calls.sell).toBe(1);
    expect(provider.calls.getReceipt).toBe(1);
  });

  it('after a lost answer, a receipt still processing at the provider is waited for, not sold again', async () => {
    const orderId = await orderWithoutReceipt();
    provider.loseSellAnswers = 1;
    provider.createdLookups = 1;
    await queue.enqueue(await pendingSale(orderId));

    expect(await settled(orderId)).toMatchObject({ status: 'issued', attempts: 3 });
    expect(provider.calls.sell).toBe(1);
    expect(provider.calls.getReceipt).toBe(2);
  });

  it('signs in again once when the provider rejects the cached session', async () => {
    const orderId = await orderWithoutReceipt();
    provider.failures.sell = [new FiscalSessionRejectedError()];
    await queue.enqueue(await pendingSale(orderId));

    expect(await settled(orderId)).toMatchObject({ status: 'issued', attempts: 1 });
    expect(provider.calls.signIn).toBe(2);
  });

  it('reopens the shift once when the sale is refused for it', async () => {
    const orderId = await orderWithoutReceipt();
    provider.failures.sell = [new FiscalProviderError('shift_open_failed')];
    await queue.enqueue(await pendingSale(orderId));

    expect(await settled(orderId)).toMatchObject({ status: 'issued', attempts: 1 });
    expect(provider.calls.ensureShift).toBe(2);
  });

  it('fails without calling the provider when receipts were turned off meanwhile (TC-4.15)', async () => {
    const orderId = await orderWithoutReceipt();
    const id = await pendingSale(orderId);
    await fiscalRepository.setEnabled(t.pool, venueId, false);
    await queue.enqueue(id);

    expect(await settled(orderId)).toMatchObject({ status: 'failed', error_code: 'disabled' });
    expect(provider.calls.signIn).toBe(0);
  });

  describe('sale receipt of a refunded order (U1)', () => {
    async function refundedWithSubmittedSale(orderId: string, onProvider: boolean): Promise<string> {
      const id = await pendingSale(orderId);
      if (onProvider) {
        const session = await provider.inner.signIn({ licenseKey: 'test-license-key-0001', pinCode: '1234' });
        await provider.inner.sell(session, {
          receiptId: id,
          line: { code: 'lot-1', name: 'Круасан з маслом', quantity: 1, unitPriceMinor: 2700, totalMinor: 2700 },
        });
      }
      await t.pool.query(`UPDATE fiscal_receipts SET status = 'failed', error_code = 'provider_unavailable', submitted_at = now() WHERE id = $1`, [id]);
      await t.pool.query(`UPDATE fiscal_receipts SET status = 'pending', error_code = NULL WHERE id = $1`, [id]);
      await t.pool.query(`UPDATE orders SET status = 'refunded', refunded_at = now() WHERE order_id = $1`, [orderId]);
      return id;
    }

    it('found at the provider: issued, and the refund receipt follows (TC-8.10)', async () => {
      const orderId = await orderWithoutReceipt();
      const saleId = await refundedWithSubmittedSale(orderId, true);
      await queue.enqueue(saleId);

      expect(await settled(orderId)).toMatchObject({ status: 'issued' });
      expect(await settled(orderId, 'refund')).toMatchObject({ status: 'issued', related_receipt_id: saleId });
      expect(provider.sold).toEqual([expect.objectContaining({ refundOf: saleId })]);
    });

    it('still processing at the provider: waits instead of cancelling, then the refund receipt follows', async () => {
      const orderId = await orderWithoutReceipt();
      const saleId = await refundedWithSubmittedSale(orderId, true);
      provider.createdLookups = 1;
      await queue.enqueue(saleId);

      expect(await settled(orderId)).toMatchObject({ status: 'issued' });
      expect(await settled(orderId, 'refund')).toMatchObject({ status: 'issued', related_receipt_id: saleId });
      expect(provider.sold).toEqual([expect.objectContaining({ refundOf: saleId })]);
    });

    it('not found: cancelled, and no sale is sent (TC-8.11)', async () => {
      const orderId = await orderWithoutReceipt();
      await queue.enqueue(await refundedWithSubmittedSale(orderId, false));

      expect(await settled(orderId)).toMatchObject({ status: 'cancelled' });
      expect(provider.calls.sell).toBe(0);
      expect((await receipts(orderId)).map((r) => r.kind)).toEqual(['sale']);
    });
  });

  describe('maintenance pass (TC-4.14)', () => {
    it('queues an old pending receipt and recovers a stuck sending one without a second sale', async () => {
      const orderId = await orderWithoutReceipt();
      const id = await pendingSale(orderId);
      const session = await provider.inner.signIn({ licenseKey: 'test-license-key-0001', pinCode: '1234' });
      await provider.inner.sell(session, {
        receiptId: id,
        line: { code: 'lot-1', name: 'Круасан з маслом', quantity: 1, unitPriceMinor: 2700, totalMinor: 2700 },
      });
      await t.pool.query(
        `UPDATE fiscal_receipts SET status = 'sending', attempts = 1, submitted_at = now() - interval '6 minutes',
         claimed_at = now() - interval '6 minutes', created_at = now() - interval '6 minutes' WHERE id = $1`,
        [id],
      );
      const other = await orderWithoutReceipt();
      const oldPending = await pendingSale(other);
      await t.pool.query(`UPDATE fiscal_receipts SET created_at = now() - interval '2 minutes' WHERE id = $1`, [oldPending]);

      await worker.context.get(FiscalMaintenance).sweep();

      expect(await settled(orderId)).toMatchObject({ status: 'issued', attempts: 2 });
      expect(await settled(other)).toMatchObject({ status: 'issued' });
      expect(provider.calls.sell).toBe(1);
    });

    it('leaves a young pending receipt and a cancelled one alone', async () => {
      const orderId = await orderWithoutReceipt();
      await pendingSale(orderId);
      const other = await orderWithoutReceipt();
      const cancelled = await pendingSale(other);
      await t.pool.query(`UPDATE fiscal_receipts SET status = 'cancelled', created_at = now() - interval '2 minutes' WHERE id = $1`, [cancelled]);

      await worker.context.get(FiscalMaintenance).sweep();
      await new Promise((resolve) => setTimeout(resolve, 300));

      expect((await receipts(orderId))[0]).toMatchObject({ status: 'pending', attempts: 0 });
      expect((await receipts(other))[0]).toMatchObject({ status: 'cancelled' });
      expect(provider.calls.signIn).toBe(0);
    });

    it('fails an exhausted stuck receipt instead of trying a sixth time', async () => {
      const orderId = await orderWithoutReceipt();
      const id = await pendingSale(orderId);
      await t.pool.query(
        `UPDATE fiscal_receipts SET status = 'sending', attempts = 5, claimed_at = now() - interval '6 minutes' WHERE id = $1`,
        [id],
      );

      await worker.context.get(FiscalMaintenance).sweep();

      expect(await settled(orderId)).toMatchObject({ status: 'failed', attempts: 5, error_code: 'provider_unavailable' });
      expect(provider.calls.signIn).toBe(0);
    });
  });
});
