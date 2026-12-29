import { APP_VERSION } from '../../app-version';
import { FiscalProviderError, type FiscalErrorCode } from '../fiscal-error-codes';
import type {
  FiscalCredentials,
  FiscalProvider,
  FiscalProviderReceipt,
  FiscalSellRequest,
  FiscalSession,
} from '../fiscal-provider.port';

/** Checkbox counts quantity in thousandths: 1000 is one piece. */
const QUANTITY_SCALE = 1000;
const REQUEST_TIMEOUT_MS = 5000;
const RECEIPT_TIMEOUT_MS = 10000;
const SESSION_HOURS = 8;
const CLIENT_NAME = 'F2-B2B';
const PAYMENT_LABEL = 'Оплата в застосунку';

export interface CheckboxClientOptions {
  /** How long to wait for a shift to open and for a receipt to be fiscalised. */
  pollTimeoutMs?: number;
  pollIntervalMs?: number;
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
}

type Json = Record<string, unknown>;

function isObject(value: unknown): value is Json {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function stringOrNull(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null;
}

/** `exp` of the JWT access token, if it is a JWT; never fails. */
function tokenExpiry(token: string): Date {
  const payload = token.split('.')[1];
  if (payload !== undefined) {
    try {
      const claims: unknown = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
      if (isObject(claims) && typeof claims.exp === 'number') return new Date(claims.exp * 1000);
    } catch {
      // not a JWT: the default lifetime applies
    }
  }
  return new Date(Date.now() + SESSION_HOURS * 60 * 60 * 1000);
}

const RECEIPT_STATES: Record<string, FiscalProviderReceipt['state']> = { CREATED: 'created', DONE: 'done', ERROR: 'error' };

function toReceipt(body: unknown): FiscalProviderReceipt {
  if (!isObject(body) || typeof body.id !== 'string' || typeof body.status !== 'string') {
    throw new FiscalProviderError('bad_response');
  }
  const fiscalDate = stringOrNull(body.fiscal_date);
  return {
    id: body.id,
    state: RECEIPT_STATES[body.status] ?? 'error',
    fiscalCode: stringOrNull(body.fiscal_code),
    serial: typeof body.serial === 'number' && Number.isSafeInteger(body.serial) ? body.serial : null,
    taxUrl: stringOrNull(body.tax_url),
    fiscalDate: fiscalDate !== null && !Number.isNaN(Date.parse(fiscalDate)) ? new Date(fiscalDate) : null,
    isTest: body.is_test === true,
  };
}

interface CheckboxResponse {
  status: number;
  body: unknown;
}

/**
 * Checkbox (https://api.checkbox.ua, OpenAPI 3.1 specification of the service) as a ПРРО. The license key and the
 * cashier token travel only in headers; no URL, header or body ever reaches an error, a log or the database —
 * failures are FiscalProviderError with a fixed code (architecture review D8).
 */
export class CheckboxClient implements FiscalProvider {
  private readonly fetch: typeof fetch;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly pollTimeoutMs: number;
  private readonly pollIntervalMs: number;

  constructor(
    private readonly baseUrl: string,
    options: CheckboxClientOptions = {},
  ) {
    this.fetch = options.fetch ?? fetch;
    this.sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
    this.pollTimeoutMs = options.pollTimeoutMs ?? 15000;
    this.pollIntervalMs = options.pollIntervalMs ?? 1000;
  }

  async signIn(credentials: FiscalCredentials): Promise<FiscalSession> {
    const response = await this.call('POST', '/api/v1/cashier/signinPinCode', {
      licenseKey: credentials.licenseKey,
      body: { pin_code: credentials.pinCode },
    });
    if (response.status === 401 || response.status === 403 || response.status === 422) {
      throw new FiscalProviderError('credentials_rejected');
    }
    this.expectOk(response);
    const token = isObject(response.body) ? stringOrNull(response.body.access_token) : null;
    if (token === null) throw new FiscalProviderError('bad_response');
    return { accessToken: token, expiresAt: tokenExpiry(token) };
  }

  async ensureShift(session: FiscalSession, credentials: FiscalCredentials): Promise<void> {
    if ((await this.shiftStatus(session)) === 'OPENED') return;
    const opened = await this.call('POST', '/api/v1/shifts', { session, licenseKey: credentials.licenseKey, body: {} });
    if (opened.status === 401) throw new FiscalProviderError('credentials_rejected');
    if (opened.status === 400 || opened.status === 403 || opened.status === 422) throw new FiscalProviderError('shift_open_failed');
    this.expectOk(opened);
    for (let waited = 0; waited <= this.pollTimeoutMs; waited += this.pollIntervalMs) {
      const status = await this.shiftStatus(session);
      if (status === 'OPENED') return;
      if (status === 'CLOSED' || status === null) throw new FiscalProviderError('shift_open_failed');
      await this.sleep(this.pollIntervalMs);
    }
    throw new FiscalProviderError('provider_unavailable');
  }

  async sell(session: FiscalSession, request: FiscalSellRequest): Promise<FiscalProviderReceipt> {
    const { line } = request;
    const response = await this.call('POST', '/api/v1/receipts/sell', {
      session,
      timeoutMs: RECEIPT_TIMEOUT_MS,
      body: {
        id: request.receiptId,
        goods: [
          {
            good: { code: line.code, name: line.name, price: line.unitPriceMinor },
            quantity: line.quantity * QUANTITY_SCALE,
            is_return: request.refundOf !== undefined,
          },
        ],
        payments: [{ type: 'CASHLESS', value: line.totalMinor, label: PAYMENT_LABEL }],
        ...(request.refundOf === undefined ? {} : { related_receipt_id: request.refundOf }),
      },
    });
    if (response.status === 401) throw new FiscalProviderError('credentials_rejected');
    if (response.status === 400 || response.status === 403 || response.status === 422) {
      throw new FiscalProviderError(this.isShiftError(response.body) ? 'shift_open_failed' : 'provider_rejected');
    }
    this.expectOk(response);
    let receipt = toReceipt(response.body);
    for (let waited = 0; receipt.state === 'created' && waited < this.pollTimeoutMs; waited += this.pollIntervalMs) {
      await this.sleep(this.pollIntervalMs);
      receipt = (await this.getReceipt(session, request.receiptId)) ?? receipt;
    }
    if (receipt.state === 'error') throw new FiscalProviderError('provider_rejected');
    return receipt;
  }

  async getReceipt(session: FiscalSession, receiptId: string): Promise<FiscalProviderReceipt | null> {
    const response = await this.call('GET', `/api/v1/receipts/${encodeURIComponent(receiptId)}`, { session });
    if (response.status === 404) return null;
    if (response.status === 401) throw new FiscalProviderError('credentials_rejected');
    this.expectOk(response);
    return toReceipt(response.body);
  }

  private async shiftStatus(session: FiscalSession): Promise<string | null> {
    const response = await this.call('GET', '/api/v1/cashier/shift', { session });
    if (response.status === 401) throw new FiscalProviderError('credentials_rejected');
    if (response.status === 404) return null;
    this.expectOk(response);
    return isObject(response.body) && typeof response.body.status === 'string' ? response.body.status : null;
  }

  private isShiftError(body: unknown): boolean {
    return isObject(body) && typeof body.code === 'string' && body.code.startsWith('shift.');
  }

  private expectOk(response: CheckboxResponse): void {
    if (response.status >= 200 && response.status < 300) return;
    const code: FiscalErrorCode = response.status === 429 || response.status >= 500 ? 'provider_unavailable' : 'provider_rejected';
    throw new FiscalProviderError(code);
  }

  private async call(
    method: 'GET' | 'POST',
    path: string,
    options: { session?: FiscalSession; licenseKey?: string; body?: Json; timeoutMs?: number },
  ): Promise<CheckboxResponse> {
    const headers: Record<string, string> = {
      Accept: 'application/json',
      'X-Client-Name': CLIENT_NAME,
      'X-Client-Version': APP_VERSION,
    };
    if (options.body !== undefined) headers['Content-Type'] = 'application/json';
    if (options.session !== undefined) headers.Authorization = `Bearer ${options.session.accessToken}`;
    if (options.licenseKey !== undefined) headers['X-License-Key'] = options.licenseKey;
    let response: Response;
    try {
      response = await this.fetch(`${this.baseUrl}${path}`, {
        method,
        headers,
        ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
        signal: AbortSignal.timeout(options.timeoutMs ?? REQUEST_TIMEOUT_MS),
        redirect: 'error',
      });
    } catch {
      // Network error or timeout; the cause may name the URL, so it is dropped.
      throw new FiscalProviderError('provider_unavailable');
    }
    const text = await response.text().catch(() => '');
    let body: unknown = null;
    if (text !== '') {
      try {
        body = JSON.parse(text);
      } catch {
        if (response.ok) throw new FiscalProviderError('bad_response');
      }
    }
    return { status: response.status, body };
  }
}
