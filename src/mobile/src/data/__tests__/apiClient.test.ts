import { ApiRequestError, createApiClient, REFRESH_TOKEN_KEY } from '../api/client';
import { createFakeApi, json, ME_ADMIN, tokenPair } from '../__fixtures__/fakeApi';

const BASE = 'http://api.test';

function setup(routes: Parameters<typeof createFakeApi>[0], start = 1_000_000) {
  const fake = createFakeApi(routes);
  let clock = start;
  const client = createApiClient({ baseUrl: BASE, storage: fake.storage, fetchFn: fake.fetchFn, now: () => clock, timeoutMs: 50 });
  return { ...fake, client, advance: (ms: number) => (clock += ms) };
}

describe('клієнт API: вхід і ключі', () => {
  it('вхід надсилає логін і пароль, у сховище кладе лише довгий ключ', async () => {
    const t = setup({ 'POST /v1/auth/login': [json(200, tokenPair(1))] });
    await t.client.login('admin.maria', 'correct-horse-battery');
    expect(t.calls[0]).toMatchObject({ url: `${BASE}/v1/auth/login`, method: 'POST', body: { login: 'admin.maria', password: 'correct-horse-battery' } });
    expect(await t.storage.getItem(REFRESH_TOKEN_KEY)).toBe(tokenPair(1).refresh_token);
    expect(JSON.stringify(t.storage.dump())).not.toContain('access-1');
  });

  it('запити йдуть із коротким ключем у заголовку Authorization', async () => {
    const t = setup({ 'POST /v1/auth/login': [json(200, tokenPair(1))], 'GET /v1/venue/me': [json(200, ME_ADMIN)] });
    await t.client.login('admin.maria', 'correct-horse-battery');
    await expect(t.client.get('/v1/venue/me')).resolves.toEqual(ME_ADMIN);
    expect(t.calls[1].headers.Authorization).toBe('Bearer access-1');
  });

  it('короткий ключ майже прострочений → спершу тихо оновлює пару, потім запит', async () => {
    const t = setup({
      'POST /v1/auth/login': [json(200, tokenPair(1))],
      'POST /v1/auth/refresh': [json(200, tokenPair(2))],
      'GET /v1/venue/me': [json(200, ME_ADMIN)],
    });
    await t.client.login('admin.maria', 'correct-horse-battery');
    t.advance(890_000);
    await t.client.get('/v1/venue/me');
    expect(t.calls.map((c) => `${c.method} ${c.url.replace(BASE, '')}`)).toEqual(['POST /v1/auth/login', 'POST /v1/auth/refresh', 'GET /v1/venue/me']);
    expect(t.calls[1].body).toEqual({ refresh_token: tokenPair(1).refresh_token });
    expect(t.calls[2].headers.Authorization).toBe('Bearer access-2');
    expect(await t.storage.getItem(REFRESH_TOKEN_KEY)).toBe(tokenPair(2).refresh_token);
  });

  it('сервер відповів 401 → оновлює пару один раз і повторює запит', async () => {
    const t = setup({
      'POST /v1/auth/login': [json(200, tokenPair(1))],
      'POST /v1/auth/refresh': [json(200, tokenPair(2))],
      'GET /v1/venue/me': [json(401, { code: 'UNAUTHORIZED', message: 'x' }), json(200, ME_ADMIN)],
    });
    await t.client.login('admin.maria', 'correct-horse-battery');
    await expect(t.client.get('/v1/venue/me')).resolves.toEqual(ME_ADMIN);
    expect(t.calls.filter((c) => c.url.endsWith('/refresh'))).toHaveLength(1);
  });

  it('два одночасні запити з простроченим ключем → лише одне оновлення (інакше сервер відкличе весь ланцюг)', async () => {
    const t = setup({
      'POST /v1/auth/login': [json(200, tokenPair(1))],
      'POST /v1/auth/refresh': [json(200, tokenPair(2))],
      'GET /v1/venue/me': [json(200, ME_ADMIN)],
      'GET /v1/venue/me/today': [json(200, { date: '2026-12-07', published_lots: 0, redeemed_orders: 0 })],
    });
    await t.client.login('admin.maria', 'correct-horse-battery');
    t.advance(900_000);
    await Promise.all([t.client.get('/v1/venue/me'), t.client.get('/v1/venue/me/today')]);
    expect(t.calls.filter((c) => c.url.endsWith('/refresh'))).toHaveLength(1);
  });

  it('після перезапуску (новий клієнт, те саме сховище) отримує новий ключ за збереженим', async () => {
    const t = setup({ 'POST /v1/auth/login': [json(200, tokenPair(1))], 'POST /v1/auth/refresh': [json(200, tokenPair(2))], 'GET /v1/venue/me': [json(200, ME_ADMIN)] });
    await t.client.login('admin.maria', 'correct-horse-battery');
    const restarted = createApiClient({ baseUrl: BASE, storage: t.storage, fetchFn: t.fetchFn });
    expect(await restarted.hasSession()).toBe(true);
    await restarted.get('/v1/venue/me');
    expect(t.calls[1].body).toEqual({ refresh_token: tokenPair(1).refresh_token });
    expect(t.calls[2].headers.Authorization).toBe('Bearer access-2');
  });

  it('довгий ключ недійсний → сховище очищено, повідомлено про кінець сесії', async () => {
    const t = setup({
      'POST /v1/auth/login': [json(200, tokenPair(1))],
      'POST /v1/auth/refresh': [json(401, { code: 'INVALID_REFRESH_TOKEN', message: 'x' })],
    });
    const expired = jest.fn();
    t.client.onSessionExpired(expired);
    await t.client.login('admin.maria', 'correct-horse-battery');
    t.advance(900_000);
    await expect(t.client.get('/v1/venue/me')).rejects.toMatchObject({ code: 'SESSION_EXPIRED' });
    expect(expired).toHaveBeenCalledTimes(1);
    expect(await t.client.hasSession()).toBe(false);
  });

  it('немає зв’язку під час оновлення → сесію не втрачено', async () => {
    const t = setup({ 'POST /v1/auth/login': [json(200, tokenPair(1))], 'POST /v1/auth/refresh': ['offline'] });
    await t.client.login('admin.maria', 'correct-horse-battery');
    t.advance(900_000);
    await expect(t.client.get('/v1/venue/me')).rejects.toMatchObject({ code: 'NETWORK' });
    expect(await t.client.hasSession()).toBe(true);
  });

  it('вихід повідомляє сервер довгим ключем (без короткого) і стирає ключі з телефона', async () => {
    const t = setup({ 'POST /v1/auth/login': [json(200, tokenPair(1))], 'POST /v1/auth/logout': [json(204)] });
    await t.client.login('admin.maria', 'correct-horse-battery');
    await t.client.logout();
    expect(t.calls[1]).toMatchObject({ url: `${BASE}/v1/auth/logout`, method: 'POST', body: { refresh_token: tokenPair(1).refresh_token } });
    expect(t.calls[1].headers.Authorization).toBeUndefined();
    expect(await t.client.hasSession()).toBe(false);
    expect(t.storage.dump()).toEqual({});
  });

  it.each([
    ['немає зв’язку', 'offline' as const],
    ['сервер мовчить', 'hang' as const],
    ['збій сервера', json(500, { code: 'INTERNAL_ERROR', message: 'x' })],
  ])('вихід: %s → ключі однаково стерто, без помилки', async (_name, reply) => {
    const t = setup({ 'POST /v1/auth/login': [json(200, tokenPair(1))], 'POST /v1/auth/logout': [reply] });
    await t.client.login('admin.maria', 'correct-horse-battery');
    await expect(t.client.logout()).resolves.toBeUndefined();
    expect(t.storage.dump()).toEqual({});
    await expect(t.client.get('/v1/venue/me')).rejects.toMatchObject({ code: 'SESSION_EXPIRED' });
  });

  it('вихід без збереженого входу не звертається до сервера', async () => {
    const t = setup({});
    await t.client.logout();
    expect(t.calls).toHaveLength(0);
  });

  it('вихід під час тихого оновлення чекає його й відкликає новий ключ', async () => {
    const t = setup({
      'POST /v1/auth/login': [json(200, tokenPair(1))],
      'POST /v1/auth/refresh': [json(200, tokenPair(2))],
      'POST /v1/auth/logout': [json(204)],
      'GET /v1/venue/me': [json(200, ME_ADMIN)],
    });
    await t.client.login('admin.maria', 'correct-horse-battery');
    t.advance(900_000);
    const pending = t.client.get('/v1/venue/me').catch(() => null);
    await t.client.logout();
    await pending;
    const logoutCall = t.calls.find((c) => c.url.endsWith('/logout'));
    expect(logoutCall?.body).toEqual({ refresh_token: tokenPair(2).refresh_token });
    expect(t.storage.dump()).toEqual({});
  });

  it('стирання ключів без звернення до сервера', async () => {
    const t = setup({ 'POST /v1/auth/login': [json(200, tokenPair(1))] });
    await t.client.login('admin.maria', 'correct-horse-battery');
    await t.client.clear();
    expect(await t.client.hasSession()).toBe(false);
    expect(t.storage.dump()).toEqual({});
  });
});

describe('клієнт API: помилки', () => {
  it('код і подробиці беруться з тіла помилки', async () => {
    const t = setup({ 'POST /v1/auth/login': [json(423, { code: 'ACCOUNT_LOCKED', message: 'x', details: { locked_until: '2026-12-07T12:15:00.000Z' } })] });
    const err = await t.client.login('admin.maria', 'wrong-password-123').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiRequestError);
    expect(err).toMatchObject({ status: 423, code: 'ACCOUNT_LOCKED', details: { locked_until: '2026-12-07T12:15:00.000Z' } });
  });

  it('мережа недоступна або сервер мовчить → NETWORK', async () => {
    const offline = setup({ 'POST /v1/auth/login': ['offline'] });
    await expect(offline.client.login('admin.maria', 'correct-horse-battery')).rejects.toMatchObject({ code: 'NETWORK' });
    const silent = setup({ 'POST /v1/auth/login': ['hang'] });
    await expect(silent.client.login('admin.maria', 'correct-horse-battery')).rejects.toMatchObject({ code: 'NETWORK' });
  });

  it('запит без входу → SESSION_EXPIRED без звернення до сервера', async () => {
    const t = setup({});
    await expect(t.client.get('/v1/venue/me')).rejects.toMatchObject({ code: 'SESSION_EXPIRED' });
    expect(t.calls).toHaveLength(0);
  });
});

describe('клієнт API: файли', () => {
  it('тіло FormData йде як є, без JSON content-type; JSON-запити — з ним', async () => {
    let seen: { headers: Record<string, string>; body: unknown }[] = [];
    const fetchFn = async (_u: string, init?: RequestInit) => {
      seen.push({ headers: (init?.headers ?? {}) as Record<string, string>, body: init?.body });
      return { ok: true, status: 200, json: async () => (_u.endsWith('/login') ? tokenPair(1) : {}) } as Response;
    };
    const client = createApiClient({ baseUrl: BASE, storage: createFakeApi({}).storage, fetchFn });
    await client.login('a', 'b');
    seen = [];
    const form = new FormData();
    form.append('image', { uri: 'file:///x.jpg', name: 'x.jpg', type: 'image/jpeg' } as unknown as Blob);
    await client.request('POST', '/v1/venue/recognition-jobs', form);
    await client.request('POST', '/v1/venue/x', { a: 1 });
    expect(seen[0].body).toBe(form);
    expect(seen[0].headers['Content-Type']).toBeUndefined();
    expect(seen[0].headers.Authorization).toBe('Bearer access-1');
    expect(seen[1].headers['Content-Type']).toBe('application/json');
    expect(seen[1].body).toBe('{"a":1}');
  });
});
