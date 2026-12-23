import { createApiClient } from '../api/client';
import { createApiPosService } from '../api/pos';
import { normalizePosterAccount, PosError, validatePosConnect } from '../pos';
import { createFakeApi, json, tokenPair } from '../__fixtures__/fakeApi';

const BASE = 'http://api.test';
const CONN = {
  provider: 'poster', account: 'pekarnia-zhyto', status: 'connected', import_time: '21:00', pickup_from: '21:30', pickup_to: '22:30',
  publish_immediately: true, last_error_code: null, last_error_at: null, last_success_at: null, last_failed_run_id: null,
  last_warning_run_id: null, version: 1, created_at: '2026-12-20T10:00:00.000Z', updated_at: '2026-12-20T10:00:00.000Z',
};
const RUN = { id: '11111111-1111-4111-8111-111111111111', kind: 'stock', trigger: 'schedule', status: 'succeeded', created: 8, updated: 2, skipped: 1, floor_applied: 2, error_code: null, warning_code: null, created_at: '2026-12-23T19:00:00.000Z', started_at: '2026-12-23T19:00:01.000Z', finished_at: '2026-12-23T19:00:05.000Z' };

function setup(routes: Parameters<typeof createFakeApi>[0]) {
  const fake = createFakeApi({ 'POST /v1/auth/login': [json(200, tokenPair(1))], ...routes });
  const client = createApiClient({ baseUrl: BASE, storage: fake.storage, fetchFn: fake.fetchFn, timeoutMs: 50 });
  return { ...fake, service: createApiPosService(client), login: () => client.login('admin.maria', 'correct-horse-battery') };
}
const last = (t: { calls: { method: string; url: string; body: unknown }[] }) => t.calls[t.calls.length - 1];

describe('сервіс каси через бекенд (/v1/venue/pos-connection)', () => {
  it('get: 200 → підключення; 404 → null (каса не підключена)', async () => {
    const t = setup({ 'GET /v1/venue/pos-connection': [json(200, CONN), json(404, { code: 'NOT_FOUND', message: 'x' })] });
    await t.login();
    await expect(t.service.get()).resolves.toEqual(CONN);
    await expect(t.service.get()).resolves.toBeNull();
  });

  it('connect: PUT з account і token', async () => {
    const t = setup({ 'PUT /v1/venue/pos-connection': [json(200, CONN)] });
    await t.login();
    await expect(t.service.connect({ account: 'pekarnia-zhyto', token: 'secret-key-1' })).resolves.toEqual(CONN);
    expect(last(t)).toMatchObject({ method: 'PUT', url: `${BASE}/v1/venue/pos-connection`, body: { account: 'pekarnia-zhyto', token: 'secret-key-1' } });
  });

  it.each([
    ['400 → TOKEN_REJECTED', json(400, { code: 'VALIDATION_ERROR', message: 'x', details: { fields: [{ field: 'token', issue: 'was rejected by the POS' }] } }), 'TOKEN_REJECTED'],
    ['400 account_mismatch → ACCOUNT_MISMATCH', json(400, { code: 'VALIDATION_ERROR', message: 'x', details: { fields: [{ field: 'account', issue: 'account_mismatch' }] } }), 'ACCOUNT_MISMATCH'],
    ['400 інша помилка поля account → VALIDATION', json(400, { code: 'VALIDATION_ERROR', message: 'x', details: { fields: [{ field: 'account', issue: 'must contain only lowercase latin letters' }] } }), 'VALIDATION'],
    ['409 → ACCOUNT_TAKEN', json(409, { code: 'POS_ACCOUNT_TAKEN', message: 'x' }), 'ACCOUNT_TAKEN'],
    ['503 → UNAVAILABLE', json(503, { code: 'SERVICE_UNAVAILABLE', message: 'x' }), 'UNAVAILABLE'],
    ['немає зв’язку → NETWORK', 'offline' as const, 'NETWORK'],
  ])('connect: %s', async (_n, reply, code) => {
    const t = setup({ 'PUT /v1/venue/pos-connection': [reply] });
    await t.login();
    const err = await t.service.connect({ account: 'a', token: 'b' }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(PosError);
    expect(err).toMatchObject({ code });
  });

  it('updateSettings: PUT лише з переданими полями (без account і token)', async () => {
    const t = setup({ 'PUT /v1/venue/pos-connection': [json(200, { ...CONN, publish_immediately: false })] });
    await t.login();
    await expect(t.service.updateSettings({ publish_immediately: false })).resolves.toMatchObject({ publish_immediately: false });
    expect(last(t).body).toEqual({ publish_immediately: false });
  });

  it('disconnect: DELETE → 204', async () => {
    const t = setup({ 'DELETE /v1/venue/pos-connection': [json(204)] });
    await t.login();
    await expect(t.service.disconnect()).resolves.toBeUndefined();
    expect(last(t)).toMatchObject({ method: 'DELETE', url: `${BASE}/v1/venue/pos-connection` });
  });

  it('listImports: items із журналу, floor_applied зберігається', async () => {
    const t = setup({ 'GET /v1/venue/pos-connection/imports': [json(200, { items: [RUN] })] });
    await t.login();
    const runs = await t.service.listImports();
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({ created: 8, updated: 2, skipped: 1, floor_applied: 2 });
  });

  it('importNow: POST /imports → id запуску', async () => {
    const t = setup({ 'POST /v1/venue/pos-connection/imports': [json(202, { id: RUN.id })] });
    await t.login();
    await expect(t.service.importNow()).resolves.toEqual({ id: RUN.id });
    expect(last(t)).toMatchObject({ method: 'POST', url: `${BASE}/v1/venue/pos-connection/imports` });
  });

  it('importNow: 503 → UNAVAILABLE', async () => {
    const t = setup({ 'POST /v1/venue/pos-connection/imports': [json(503, { code: 'SERVICE_UNAVAILABLE', message: 'x' })] });
    await t.login();
    await expect(t.service.importNow()).rejects.toMatchObject({ code: 'UNAVAILABLE' });
  });

  it('403 для касира → FORBIDDEN', async () => {
    const t = setup({ 'GET /v1/venue/pos-connection': [json(403, { code: 'FORBIDDEN', message: 'x' })] });
    await t.login();
    await expect(t.service.get()).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });
});

describe('перевірка форми підключення каси', () => {
  it('порожні поля — підказки', () => {
    const e = validatePosConnect({ account: '  ', token: '' });
    expect(e.account).toEqual(expect.any(String));
    expect(e.token).toEqual(expect.any(String));
  });
  it('коректні — без помилок', () => {
    expect(validatePosConnect({ account: 'pekarnia-zhyto', token: '123456:abcdef' })).toEqual({ account: null, token: null });
  });
  it.each(['https://pekarnia-zhyto.joinposter.com/', 'http://pekarnia-zhyto.joinposter.com', '  Pekarnia-Zhyto.JoinPoster.com ', 'pekarnia-zhyto/'])(
    'повна адреса %p — приймається',
    (account) => {
      expect(validatePosConnect({ account, token: '123456:abcdef' }).account).toBeNull();
    },
  );
  it.each([['https://pekarnia-zhyto.joinposter.com/', 'pekarnia-zhyto'], [' Cafe-1.JOINPOSTER.COM ', 'cafe-1'], ['cafe', 'cafe']])(
    'normalizePosterAccount(%p) → %p',
    (input, expected) => {
      expect(normalizePosterAccount(input)).toBe(expected);
    },
  );
  it.each(['https://', 'https://joinposter.com', 'https://pekarnia-zhyto.joinposter.com/manage'])('адреса без назви акаунта %p — помилка', (account) => {
    expect(validatePosConnect({ account, token: '123456:abcdef' }).account).toEqual(expect.any(String));
  });
});
