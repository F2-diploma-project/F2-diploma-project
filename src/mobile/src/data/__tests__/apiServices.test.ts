import { AuthError } from '../auth';
import { createApiAuthService, createApiProfileService } from '../api/services';
import { createApiClient } from '../api/client';
import { posServiceFor, resolveDataSource } from '../services';
import { createFakeApi, json, ME_ADMIN, tokenPair } from '../__fixtures__/fakeApi';

const BASE = 'http://api.test';

function setup(routes: Parameters<typeof createFakeApi>[0]) {
  const fake = createFakeApi(routes);
  const client = createApiClient({ baseUrl: BASE, storage: fake.storage, fetchFn: fake.fetchFn, timeoutMs: 50 });
  return { ...fake, client, auth: createApiAuthService(client, fake.storage), profile: createApiProfileService(client) };
}

describe('вхід через бекенд', () => {
  it('успіх → сесія з роллю й логіном із GET /v1/venue/me', async () => {
    const t = setup({ 'POST /v1/auth/login': [json(200, tokenPair(1))], 'GET /v1/venue/me': [json(200, ME_ADMIN)] });
    await expect(t.auth.login('admin.maria', 'correct-horse-battery')).resolves.toEqual({ role: 'admin', login: 'admin.maria' });
  });

  it('оператор платформи: роль із ключа, без GET /v1/venue/me (оператор не належить закладу)', async () => {
    const claims = btoa(JSON.stringify({ sub: 'u1', role: 'operator', venue_id: null })).replace(/=+$/, '');
    const operatorPair = { ...tokenPair(1), access_token: `h.${claims}.s` };
    const t = setup({ 'POST /v1/auth/login': [json(200, operatorPair)] });
    await expect(t.auth.login('operator.ira', 'correct-horse-battery')).resolves.toEqual({ role: 'operator', login: 'operator.ira' });
    expect(t.calls.map((c) => c.url)).toEqual([`${BASE}/v1/auth/login`]);
    await expect(t.auth.restore!()).resolves.toEqual({ role: 'operator', login: 'operator.ira' });
  });

  it.each([
    ['401 → невірний логін або пароль', json(401, { code: 'INVALID_CREDENTIALS', message: 'x' }), { code: 'INVALID_CREDENTIALS' }],
    ['423 → заблоковано, з часом', json(423, { code: 'ACCOUNT_LOCKED', message: 'x', details: { locked_until: '2026-12-07T12:15:00.000Z' } }), { code: 'ACCOUNT_LOCKED', lockedUntil: '2026-12-07T12:15:00.000Z' }],
    ['429 → забагато спроб', json(429, { code: 'RATE_LIMITED', message: 'x', details: { retry_after_seconds: 30 } }), { code: 'TOO_MANY_REQUESTS' }],
    ['немає зв’язку', 'offline' as const, { code: 'NETWORK' }],
    ['збій сервера', json(500, { code: 'INTERNAL_ERROR', message: 'x' }), { code: 'NETWORK' }],
  ])('%s', async (_name, reply, expected) => {
    const t = setup({ 'POST /v1/auth/login': [reply] });
    const err = await t.auth.login('admin.maria', 'correct-horse-battery').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(AuthError);
    expect(err).toMatchObject(expected);
  });

  it('вихід відкликає вхід на сервері', async () => {
    const t = setup({ 'POST /v1/auth/login': [json(200, tokenPair(1))], 'GET /v1/venue/me': [json(200, ME_ADMIN)], 'POST /v1/auth/logout': [json(204)] });
    await t.auth.login('admin.maria', 'correct-horse-battery');
    await t.auth.logout!();
    expect(t.calls.at(-1)).toMatchObject({ url: `${BASE}/v1/auth/logout`, body: { refresh_token: tokenPair(1).refresh_token } });
    expect(t.storage.dump()).toEqual({});
  });

  it('вихід без зв’язку однаково стирає вхід з телефона', async () => {
    const t = setup({ 'POST /v1/auth/login': [json(200, tokenPair(1))], 'GET /v1/venue/me': [json(200, ME_ADMIN)], 'POST /v1/auth/logout': ['offline'] });
    await t.auth.login('admin.maria', 'correct-horse-battery');
    await expect(t.auth.logout!()).resolves.toBeUndefined();
    await expect(t.auth.restore!()).resolves.toBeNull();
    expect(t.storage.dump()).toEqual({});
  });

  it('вхід переживає перезапуск, вихід — ні', async () => {
    const t = setup({ 'POST /v1/auth/login': [json(200, tokenPair(1))], 'GET /v1/venue/me': [json(200, ME_ADMIN)], 'POST /v1/auth/logout': [json(204)] });
    await t.auth.login('admin.maria', 'correct-horse-battery');
    const restarted = createApiAuthService(createApiClient({ baseUrl: BASE, storage: t.storage, fetchFn: t.fetchFn }), t.storage);
    await expect(restarted.restore!()).resolves.toEqual({ role: 'admin', login: 'admin.maria' });
    await restarted.logout!();
    await expect(restarted.restore!()).resolves.toBeNull();
    expect(t.storage.dump()).toEqual({});
  });

  it('порожнє сховище → гість', async () => {
    await expect(setup({}).auth.restore!()).resolves.toBeNull();
  });

  it('кінець сесії на сервері → сповіщення для застосунку', async () => {
    const t = setup({
      'POST /v1/auth/login': [json(200, tokenPair(1))],
      'GET /v1/venue/me': [json(200, ME_ADMIN)],
      'GET /v1/venue/me/today': [json(401, { code: 'UNAUTHORIZED', message: 'x' })],
      'POST /v1/auth/refresh': [json(401, { code: 'INVALID_REFRESH_TOKEN', message: 'x' })],
    });
    const expired = jest.fn();
    t.auth.onSessionExpired!(expired);
    await t.auth.login('admin.maria', 'correct-horse-battery');
    await expect(t.profile.today()).rejects.toBeTruthy();
    expect(expired).toHaveBeenCalled();
    await expect(t.auth.restore!()).resolves.toBeNull();
  });
});

describe('профіль через бекенд', () => {
  it('хто я: photo_url з API стає photo', async () => {
    const t = setup({ 'POST /v1/auth/login': [json(200, tokenPair(1))], 'GET /v1/venue/me': [json(200, ME_ADMIN)] });
    await t.client.login('admin.maria', 'correct-horse-battery');
    await expect(t.profile.me('admin.maria')).resolves.toEqual({ staff: ME_ADMIN.staff, venue: { name: 'Пекарня «Жито»', photo: null } });
  });

  it('підсумок дня — як є', async () => {
    const today = { date: '2026-12-07', published_lots: 2, redeemed_orders: 1 };
    const t = setup({ 'POST /v1/auth/login': [json(200, tokenPair(1))], 'GET /v1/venue/me/today': [json(200, today)] });
    await t.client.login('admin.maria', 'correct-horse-battery');
    await expect(t.profile.today()).resolves.toEqual(today);
  });
});

describe('перемикач «тестові дані / бекенд»', () => {
  it('за замовчуванням — тестові дані', () => {
    expect(resolveDataSource(undefined, undefined)).toEqual({ kind: 'mock' });
    expect(resolveDataSource('mock', 'http://localhost:3000')).toEqual({ kind: 'mock' });
  });

  it('api з адресою → бекенд (без скісної риски в кінці)', () => {
    expect(resolveDataSource('api', 'http://localhost:3000/')).toEqual({ kind: 'api', baseUrl: 'http://localhost:3000' });
  });

  it('api без адреси — помилка налаштувань, а не тихий перехід на заглушку', () => {
    expect(() => resolveDataSource('api', '')).toThrow(/EXPO_PUBLIC_API_URL/);
  });

  it('каса: на тестових даних — Poster; з бекендом — «не підключено» (каси на сервері ще немає)', async () => {
    await expect(posServiceFor({ kind: 'mock' }).pos()).resolves.toMatchObject({ connected: true, provider: 'Poster' });
    await expect(posServiceFor({ kind: 'api', baseUrl: 'http://api.test' }).pos()).resolves.toEqual({
      connected: false, provider: null, import_time: null, import_before_close_min: null,
    });
  });
});
