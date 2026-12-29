import { FiscalProviderError } from '../fiscal-error-codes';
import { CheckboxClient } from './checkbox.client';

const BASE = 'https://checkbox.test.invalid';
const LICENSE_KEY = 'secret-license-key-123';
const PIN = '4321';
const TOKEN = 'cashier-token-xyz';
const session = { accessToken: TOKEN, expiresAt: new Date(Date.now() + 60_000) };
const line = { code: 'lot-1', name: 'Круасан', quantity: 2, unitPriceMinor: 2700, totalMinor: 5400 };

interface Call {
  method: string;
  url: string;
  headers: Record<string, string>;
  body: unknown;
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

/** A scripted Checkbox: each call takes the next answer and is recorded. */
function scripted(...answers: (Response | Error)[]): { client: CheckboxClient; calls: Call[] } {
  const calls: Call[] = [];
  const fakeFetch = (input: string, init?: RequestInit): Promise<Response> => {
    const body = typeof init?.body === 'string' ? (JSON.parse(init.body) as unknown) : null;
    calls.push({ method: init?.method ?? 'GET', url: input, headers: (init?.headers ?? {}) as Record<string, string>, body });
    const next = answers.shift();
    if (next === undefined) throw new Error('unexpected call');
    return next instanceof Error ? Promise.reject(next) : Promise.resolve(next);
  };
  const client = new CheckboxClient(BASE, { fetch: fakeFetch as unknown as typeof fetch, sleep: () => Promise.resolve(), pollIntervalMs: 1, pollTimeoutMs: 5 });
  return { client, calls };
}

async function codeOf(work: Promise<unknown>): Promise<string> {
  try {
    await work;
  } catch (error) {
    if (error instanceof FiscalProviderError) {
      expect(error.message).not.toContain(LICENSE_KEY);
      expect(error.message).not.toContain(PIN);
      expect(error.message).not.toContain(TOKEN);
      expect(error.cause).toBeUndefined();
      return error.code;
    }
    throw error;
  }
  throw new Error('expected a failure');
}

describe('CheckboxClient (Checkbox OpenAPI 3.1, architecture review D6/D8)', () => {
  it('signs the cashier in by PIN with the license key in a header only (TC-1.1)', async () => {
    const { client, calls } = scripted(json(200, { access_token: TOKEN, token_type: 'bearer' }));

    const result = await client.signIn({ licenseKey: LICENSE_KEY, pinCode: PIN });

    expect(result.accessToken).toBe(TOKEN);
    expect(calls[0]).toMatchObject({ method: 'POST', url: `${BASE}/api/v1/cashier/signinPinCode`, body: { pin_code: PIN } });
    expect(calls[0]?.headers['X-License-Key']).toBe(LICENSE_KEY);
    expect(calls[0]?.headers['X-Client-Name']).toBe('F2-B2B');
    expect(calls[0]?.url).not.toContain(LICENSE_KEY);
  });

  it.each([401, 403, 422])('turns a %i on sign-in into credentials_rejected, with no provider text', async (status) => {
    const { client } = scripted(json(status, { message: `bad key ${LICENSE_KEY}` }));

    expect(await codeOf(client.signIn({ licenseKey: LICENSE_KEY, pinCode: PIN }))).toBe('credentials_rejected');
  });

  it('turns a network failure, a timeout and a 5xx into provider_unavailable (TC-1.6)', async () => {
    expect(await codeOf(scripted(new Error(`connect ECONNREFUSED ${BASE}`)).client.signIn({ licenseKey: LICENSE_KEY, pinCode: PIN }))).toBe(
      'provider_unavailable',
    );
    expect(await codeOf(scripted(json(503, {})).client.signIn({ licenseKey: LICENSE_KEY, pinCode: PIN }))).toBe('provider_unavailable');
    expect(await codeOf(scripted(json(429, {})).client.signIn({ licenseKey: LICENSE_KEY, pinCode: PIN }))).toBe('provider_unavailable');
  });

  it('does nothing when the shift is open, and opens and waits for it otherwise', async () => {
    const open = scripted(json(200, { id: 's1', status: 'OPENED' }));
    await open.client.ensureShift(session, { licenseKey: LICENSE_KEY, pinCode: PIN });
    expect(open.calls).toHaveLength(1);

    const closed = scripted(
      json(200, null),
      json(202, { id: 's2', status: 'CREATED' }),
      json(200, { id: 's2', status: 'OPENING' }),
      json(200, { id: 's2', status: 'OPENED' }),
    );
    await closed.client.ensureShift(session, { licenseKey: LICENSE_KEY, pinCode: PIN });
    expect(closed.calls.map((c) => `${c.method} ${c.url.slice(BASE.length)}`)).toEqual([
      'GET /api/v1/cashier/shift',
      'POST /api/v1/shifts',
      'GET /api/v1/cashier/shift',
      'GET /api/v1/cashier/shift',
    ]);
    expect(closed.calls[1]?.headers.Authorization).toBe(`Bearer ${TOKEN}`);
    expect(closed.calls[1]?.headers['X-License-Key']).toBe(LICENSE_KEY);
  });

  it('reports shift_open_failed when the new shift closes', async () => {
    const { client } = scripted(json(200, null), json(202, { status: 'CREATED' }), json(200, { status: 'CLOSED' }));

    expect(await codeOf(client.ensureShift(session, { licenseKey: LICENSE_KEY, pinCode: PIN }))).toBe('shift_open_failed');
  });

  it('sends a sale under our receipt id with kopiykas, thousandths and a cashless payment, and waits until DONE', async () => {
    const { client, calls } = scripted(
      json(201, { id: 'r-1', status: 'CREATED' }),
      json(200, { id: 'r-1', status: 'DONE', fiscal_code: 'TEST-42', serial: 7, fiscal_date: '2026-12-28T10:00:00+02:00', tax_url: null, is_test: true }),
    );

    const receipt = await client.sell(session, { receiptId: 'r-1', line });

    expect(calls[0]?.body).toEqual({
      id: 'r-1',
      goods: [{ good: { code: 'lot-1', name: 'Круасан', price: 2700 }, quantity: 2000, is_return: false }],
      payments: [{ type: 'CASHLESS', value: 5400, label: 'Оплата в застосунку' }],
    });
    expect(receipt).toMatchObject({ id: 'r-1', state: 'done', fiscalCode: 'TEST-42', serial: 7, isTest: true });
  });

  it('marks a refund receipt as a return of the sale receipt (FR-FIS-13)', async () => {
    const { client, calls } = scripted(json(201, { id: 'r-2', status: 'DONE', fiscal_code: 'TEST-43' }));

    await client.sell(session, { receiptId: 'r-2', line, refundOf: 'r-1' });

    expect(calls[0]?.body).toMatchObject({ related_receipt_id: 'r-1', goods: [{ is_return: true }] });
  });

  it('tells a shift error from any other refusal of a receipt', async () => {
    expect(await codeOf(scripted(json(400, { code: 'shift.not_opened', message: 'x' })).client.sell(session, { receiptId: 'r', line }))).toBe(
      'shift_open_failed',
    );
    expect(await codeOf(scripted(json(422, { detail: [] })).client.sell(session, { receiptId: 'r', line }))).toBe('provider_rejected');
    expect(await codeOf(scripted(json(201, { id: 'r', status: 'ERROR' })).client.sell(session, { receiptId: 'r', line }))).toBe(
      'provider_rejected',
    );
  });

  it('finds a receipt by our id, or reports that there is none', async () => {
    expect(await scripted(json(404, { message: 'not found' })).client.getReceipt(session, 'r-9')).toBeNull();
    expect(await scripted(json(200, { id: 'r-9', status: 'DONE', fiscal_code: 'F' })).client.getReceipt(session, 'r-9')).toMatchObject({
      state: 'done',
      fiscalCode: 'F',
    });
  });

  it('treats an answer it cannot read as bad_response', async () => {
    expect(await codeOf(scripted(new Response('<html>', { status: 200 })).client.signIn({ licenseKey: LICENSE_KEY, pinCode: PIN }))).toBe(
      'bad_response',
    );
    expect(await codeOf(scripted(json(200, { token_type: 'bearer' })).client.signIn({ licenseKey: LICENSE_KEY, pinCode: PIN }))).toBe(
      'bad_response',
    );
  });
});
