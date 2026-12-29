import { createApiClient } from '../api/client';
import { createApiFiscalService } from '../api/fiscal';
import { FiscalError, fiscalStatus, validFiscalConnect } from '../fiscal';
import { createMockFiscalService } from '../mockFiscal';
import { createFakeApi, json, tokenPair } from '../__fixtures__/fakeApi';

const BASE = 'http://api.test';
const PATH = '/v1/venue/fiscal-connection';
const OFF = { connected: false, provider: null, enabled: false, status: null, last_error_code: null, connected_at: null };
const ON = { connected: true, provider: 'checkbox', enabled: true, status: 'connected', last_error_code: null, connected_at: '2026-12-29T10:00:00.000Z' };

function setup(routes: Parameters<typeof createFakeApi>[0]) {
  const fake = createFakeApi({ 'POST /v1/auth/login': [json(200, tokenPair(1))], ...routes });
  const client = createApiClient({ baseUrl: BASE, storage: fake.storage, fetchFn: fake.fetchFn, timeoutMs: 50 });
  return { ...fake, service: createApiFiscalService(client), login: () => client.login('admin.maria', 'correct-horse-battery') };
}
const last = (t: { calls: { method: string; url: string; body: unknown }[] }) => t.calls[t.calls.length - 1];
const codeOf = async (work: Promise<unknown>) => work.then(() => 'none', (e: unknown) => (e instanceof FiscalError ? e.code : 'other'));

describe('фіскальні чеки через бекенд (/v1/venue/fiscal-connection)', () => {
  it('get: стан каси; 404 → MODULE_OFF (модуль вимкнено)', async () => {
    const t = setup({ [`GET ${PATH}`]: [json(200, ON), json(404, { code: 'NOT_FOUND', message: 'x' })] });
    await t.login();
    await expect(t.service.get()).resolves.toEqual(ON);
    expect(await codeOf(t.service.get())).toBe('MODULE_OFF');
  });

  it('connect: PUT з license_key і pin_code', async () => {
    const t = setup({ [`PUT ${PATH}`]: [json(200, ON)] });
    await t.login();
    await expect(t.service.connect({ license_key: 'lic-key-123456', pin_code: '1234' })).resolves.toEqual(ON);
    expect(last(t)).toMatchObject({ method: 'PUT', url: `${BASE}${PATH}`, body: { license_key: 'lic-key-123456', pin_code: '1234' } });
  });

  it.each([
    ['400 credentials_rejected → CREDENTIALS_REJECTED', json(400, { code: 'VALIDATION_ERROR', message: 'x', details: { fields: [{ field: 'pin_code', issue: 'credentials_rejected' }] } }), 'CREDENTIALS_REJECTED'],
    ['400 інша помилка → VALIDATION', json(400, { code: 'VALIDATION_ERROR', message: 'x', details: { fields: [{ field: 'license_key', issue: 'too short' }] } }), 'VALIDATION'],
    ['503 → UNAVAILABLE', json(503, { code: 'SERVICE_UNAVAILABLE', message: 'x' }), 'UNAVAILABLE'],
    ['429 → RATE_LIMITED', json(429, { code: 'RATE_LIMITED', message: 'x' }), 'RATE_LIMITED'],
    ['404 → MODULE_OFF', json(404, { code: 'NOT_FOUND', message: 'x' }), 'MODULE_OFF'],
  ])('connect: %s', async (_name, answer, code) => {
    const t = setup({ [`PUT ${PATH}`]: [answer] });
    await t.login();
    expect(await codeOf(t.service.connect({ license_key: 'lic-key-123456', pin_code: '1234' }))).toBe(code);
  });

  it('setEnabled: PUT лише з enabled; disconnect: DELETE', async () => {
    const t = setup({ [`PUT ${PATH}`]: [json(200, { ...ON, enabled: false })], [`DELETE ${PATH}`]: [json(204, null)] });
    await t.login();
    await expect(t.service.setEnabled(false)).resolves.toMatchObject({ enabled: false });
    expect(last(t)).toMatchObject({ method: 'PUT', body: { enabled: false } });
    await t.service.disconnect();
    expect(last(t)).toMatchObject({ method: 'DELETE', url: `${BASE}${PATH}` });
  });
});

describe('фіскальні чеки: правила й стан для інших екранів', () => {
  it('ключ 8–128 символів без пробілів, PIN — 4–16 цифр', () => {
    expect(validFiscalConnect({ license_key: 'lic-key-123456', pin_code: '1234' })).toBe(true);
    expect(validFiscalConnect({ license_key: 'short', pin_code: '1234' })).toBe(false);
    expect(validFiscalConnect({ license_key: 'with space key', pin_code: '1234' })).toBe(false);
    expect(validFiscalConnect({ license_key: 'lic-key-123456', pin_code: '12a4' })).toBe(false);
    expect(validFiscalConnect({ license_key: ' lic-key-123456 ', pin_code: ' 1234 ' })).toBe(true);
  });

  it('стан для «Налаштувань»: підключено / не підключено; модуль вимкнено чи збій → null (рядок прихований)', async () => {
    expect(await fiscalStatus({ get: () => Promise.resolve(ON as never) })).toEqual({ connected: true });
    expect(await fiscalStatus({ get: () => Promise.resolve(OFF as never) })).toEqual({ connected: false });
    expect(await fiscalStatus({ get: () => Promise.reject(new FiscalError('MODULE_OFF')) })).toBeNull();
    expect(await fiscalStatus({ get: () => Promise.reject(new FiscalError('NETWORK')) })).toBeNull();
  });

  it('заглушка: PIN 0000 відхиляє Checkbox, інакше каса підключається; відключення повертає «не підключено»', async () => {
    const mock = createMockFiscalService({ delayMs: 0 });
    expect(await mock.get()).toMatchObject({ connected: false });
    expect(await codeOf(mock.connect({ license_key: 'lic-key-123456', pin_code: '0000' }))).toBe('CREDENTIALS_REJECTED');
    expect(await mock.connect({ license_key: 'lic-key-123456', pin_code: '1234' })).toMatchObject({ connected: true, enabled: true, provider: 'fake' });
    expect(await mock.setEnabled(false)).toMatchObject({ enabled: false });
    await mock.disconnect();
    expect(await mock.get()).toMatchObject({ connected: false });
  });
});
