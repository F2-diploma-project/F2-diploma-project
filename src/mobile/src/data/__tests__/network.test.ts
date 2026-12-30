import { createApiClient } from '../api/client';
import { createApiNetworkService, createApiOperatorNetworkService } from '../api/network';
import { createApiAuthService } from '../api/services';
import { NetworkError, ruleLabel } from '../network';
import { createFakeApi, json, tokenPair } from '../__fixtures__/fakeApi';

const BASE = 'http://api.test';

function ownerPair(n: number, venueId: string | null) {
  const claims = btoa(JSON.stringify({ sub: 'o1', role: 'owner', venue_id: venueId, network_id: 'net-1' })).replace(/=+$/, '');
  return { ...tokenPair(n), access_token: `h.${claims}.s${String(n)}` };
}

function setup(routes: Parameters<typeof createFakeApi>[0]) {
  const fake = createFakeApi(routes);
  const client = createApiClient({ baseUrl: BASE, storage: fake.storage, fetchFn: fake.fetchFn, timeoutMs: 50 });
  return { ...fake, client, auth: createApiAuthService(client, fake.storage), network: createApiNetworkService(client), operator: createApiOperatorNetworkService(client) };
}

describe('власник мережі (PRD 7)', () => {
  it('вхід → «Усі точки» без GET /v1/venue/me; перехід у точку — нова пара ключів у тому самому вході', async () => {
    const t = setup({ 'POST /v1/auth/login': [json(200, ownerPair(1, null))], 'POST /v1/auth/switch-venue': [json(200, ownerPair(2, 'p1'))] });
    await expect(t.auth.login('owner.khlib', 'correct-horse-battery')).resolves.toEqual({ role: 'owner', login: 'owner.khlib', owner: { venueId: null } });
    expect(t.calls.map((c) => c.url)).toEqual([`${BASE}/v1/auth/login`]);

    const inPoint = await t.auth.switchVenue!('owner.khlib', { id: 'p1', name: 'Поділ' });
    expect(inPoint).toEqual({ role: 'admin', login: 'owner.khlib', owner: { venueId: 'p1', venueName: 'Поділ' } });
    expect(t.calls.at(-1)).toMatchObject({ url: `${BASE}/v1/auth/switch-venue`, body: { refresh_token: tokenPair(1).refresh_token, venue_id: 'p1' } });
    await expect(t.client.actingVenue()).resolves.toBe('p1');
    await expect(t.auth.restore!()).resolves.toEqual(inPoint);
  });

  it('після перезапуску точку вивели з мережі → «Усі точки»', async () => {
    const t = setup({
      'POST /v1/auth/login': [json(200, ownerPair(1, null))],
      'POST /v1/auth/switch-venue': [json(200, ownerPair(2, 'p1'))],
      'POST /v1/auth/refresh': [json(200, ownerPair(3, null))],
    });
    await t.auth.login('owner.khlib', 'correct-horse-battery');
    await t.auth.switchVenue!('owner.khlib', { id: 'p1', name: 'Поділ' });
    // Новий запуск: короткого ключа в памʼяті немає, сервер оновлює ключі вже без точки.
    const restarted = setup({ 'POST /v1/auth/refresh': [json(200, ownerPair(3, null))] });
    for (const [k, v] of Object.entries(t.storage.dump())) await restarted.storage.setItem(k, v);
    await expect(restarted.auth.restore!()).resolves.toEqual({ role: 'owner', login: 'owner.khlib', owner: { venueId: null } });
  });

  it('короткий ключ сплив → перехід у точку спершу оновлює ключі й передає вже новий довгий ключ', async () => {
    const t = setup({ 'POST /v1/auth/login': [json(200, ownerPair(1, null))] });
    await t.auth.login('owner.khlib', 'correct-horse-battery');
    // Новий запуск: короткого ключа в памʼяті немає.
    const restarted = setup({ 'POST /v1/auth/refresh': [json(200, ownerPair(3, null))], 'POST /v1/auth/switch-venue': [json(200, ownerPair(4, 'p1'))] });
    for (const [k, v] of Object.entries(t.storage.dump())) await restarted.storage.setItem(k, v);
    await restarted.client.switchVenue('p1');
    expect(restarted.calls.map((c) => c.url)).toEqual([`${BASE}/v1/auth/refresh`, `${BASE}/v1/auth/switch-venue`]);
    expect(restarted.calls.at(-1)).toMatchObject({ body: { refresh_token: tokenPair(3).refresh_token, venue_id: 'p1' } });
  });

  it('недоступна точка → помилка, сесія не змінюється', async () => {
    const t = setup({ 'POST /v1/auth/login': [json(200, ownerPair(1, null))], 'POST /v1/auth/switch-venue': [json(404, { code: 'NOT_FOUND', message: 'x' })] });
    await t.auth.login('owner.khlib', 'correct-horse-battery');
    await expect(t.auth.switchVenue!('owner.khlib', { id: 'p9', name: 'Чужа' })).rejects.toBeTruthy();
    await expect(t.auth.restore!()).resolves.toEqual({ role: 'owner', login: 'owner.khlib', owner: { venueId: null } });
  });

  it('зведений журнал передає точку й стан; помилки — коди мережі', async () => {
    const journal = { from: '2026-12-29', to: '2026-12-29', currency: 'UAH', totals: {}, days: [], items: [], next_cursor: null };
    const t = setup({
      'POST /v1/auth/login': [json(200, ownerPair(1, null))],
      'GET /v1/network/analytics/sales?from=2026-12-29&to=2026-12-29&venue_id=p1&state=redeemed': [json(200, journal)],
      'GET /v1/network/analytics/sales?from=2026-12-29&to=2026-12-29&venue_id=p9': [json(404, { code: 'NOT_FOUND', message: 'x' })],
    });
    await t.auth.login('owner.khlib', 'correct-horse-battery');
    await t.network.sales({ from: '2026-12-29', to: '2026-12-29', venue_id: 'p1', state: 'redeemed' });
    await expect(t.network.sales({ from: '2026-12-29', to: '2026-12-29', venue_id: 'p9' })).rejects.toEqual(new NetworkError('NOT_FOUND'));
  });

  it('підпис правила знижки', () => {
    expect(ruleLabel({ enabled: true, steps: [{ starts_at: '20:00', percent: 30 }, { starts_at: '21:00', percent: 50 }] })).toBe('20:00 −30 % · 21:00 −50 %');
    expect(ruleLabel({ enabled: false, steps: [{ starts_at: '20:00', percent: 30 }] })).toBe('Вимкнено');
  });
});

describe('мережі оператора', () => {
  it('вільні заклади — без мережі; заклад іншої мережі → VENUE_IN_OTHER_NETWORK', async () => {
    const claims = btoa(JSON.stringify({ sub: 'u1', role: 'operator', venue_id: null })).replace(/=+$/, '');
    const t = setup({
      'POST /v1/auth/login': [json(200, { ...tokenPair(1), access_token: `h.${claims}.s` })],
      'GET /v1/platform/venues': [json(200, { items: [{ id: 'v1', name: 'А', address: 'a', network_id: null }, { id: 'v2', name: 'Б', address: 'b', network_id: 'n1' }] })],
      'POST /v1/platform/networks/n1/venues': [json(409, { code: 'VENUE_IN_OTHER_NETWORK', message: 'x' })],
    });
    await t.auth.login('operator.ira', 'correct-horse-battery');
    await expect(t.operator.freeVenues()).resolves.toEqual([{ id: 'v1', name: 'А', address: 'a' }]);
    await expect(t.operator.addVenue('n1', 'v2')).rejects.toEqual(new NetworkError('VENUE_IN_OTHER_NETWORK'));
  });
});
