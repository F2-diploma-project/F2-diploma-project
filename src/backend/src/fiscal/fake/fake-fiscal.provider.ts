import { createHash } from 'node:crypto';
import { FiscalProviderError } from '../fiscal-error-codes';
import type {
  FiscalCredentials,
  FiscalProvider,
  FiscalProviderReceipt,
  FiscalSellRequest,
  FiscalSession,
} from '../fiscal-provider.port';

const SESSION_HOURS = 8;
/** A PIN the fake rejects, to try the "wrong keys" path without a real ПРРО. */
export const FAKE_REJECTED_PIN = '0000';
/** A license key prefix the fake treats as an unreachable service. */
export const FAKE_UNAVAILABLE_KEY_PREFIX = 'fail-';

/**
 * A ПРРО stand-in for tests, CI and demonstrations without the internet (FISCAL_PROVIDER=fake). Deterministic: the
 * fiscal code follows from the receipt id, and every receipt is a test one. Never calls the network.
 */
export class FakeFiscalProvider implements FiscalProvider {
  private readonly receipts = new Map<string, FiscalProviderReceipt>();
  private serial = 0;

  signIn(credentials: FiscalCredentials): Promise<FiscalSession> {
    if (credentials.pinCode === FAKE_REJECTED_PIN) return Promise.reject(new FiscalProviderError('credentials_rejected'));
    if (credentials.licenseKey.startsWith(FAKE_UNAVAILABLE_KEY_PREFIX)) {
      return Promise.reject(new FiscalProviderError('provider_unavailable'));
    }
    return Promise.resolve({
      accessToken: `fake-${createHash('sha256').update(credentials.licenseKey).digest('hex').slice(0, 16)}`,
      expiresAt: new Date(Date.now() + SESSION_HOURS * 60 * 60 * 1000),
    });
  }

  ensureShift(): Promise<void> {
    return Promise.resolve();
  }

  sell(_session: FiscalSession, request: FiscalSellRequest): Promise<FiscalProviderReceipt> {
    const existing = this.receipts.get(request.receiptId);
    if (existing) return Promise.resolve(existing);
    this.serial += 1;
    const receipt: FiscalProviderReceipt = {
      id: request.receiptId,
      state: 'done',
      fiscalCode: `TEST-${createHash('sha256').update(request.receiptId).digest('hex').slice(0, 10).toUpperCase()}`,
      serial: this.serial,
      taxUrl: null,
      fiscalDate: new Date(),
      isTest: true,
    };
    this.receipts.set(request.receiptId, receipt);
    return Promise.resolve(receipt);
  }

  getReceipt(_session: FiscalSession, receiptId: string): Promise<FiscalProviderReceipt | null> {
    return Promise.resolve(this.receipts.get(receiptId) ?? null);
  }
}
