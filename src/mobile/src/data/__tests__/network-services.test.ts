import { createApiClient } from '../api/client';
import { createApiNetworkService, createApiOperatorNetworkService } from '../api/network';
import { createApiAuthService } from '../api/services';
import { createMockNetworkService, createMockOperatorNetworkService } from '../mockNetwork';
import { NetworkError } from '../network';
import { createFakeApi, json, tokenPair } from '../__fixtures__/fakeApi';

const BASE = 'http://api.test';
const NOW = () => new Date('2026-12-29T12:00:00.000Z');
const rule = { enabled: true, steps: [{ starts_at: '20:00', percent: 30 }] };
const detail = { id: 'n1', name: 'Мережа', version: 1, created_at: '2026-12-01T09:00:00.000Z', venues: [], owners: [] };
const ownerRow = { id: 'o1', login: 'owner.a', display_name: 'Оксана', role: 'owner', is_active: true, created_at: '2026-12-01T09:00:00.000Z' };

async function api(routes: Parameters<typeof createFakeApi>[0]) {
  const claims = btoa(JSON.stringify({ sub: 'u1', role: 'owner', venue_id: null, network_id: 'n1' })).replace(/=+$/, '');
  const fake = createFakeApi({ ...routes, 'POST /v1/auth/login': [json(200, { ...tokenPair(1), access_token: `h.${claims}.s` })] });
  const client = createApiClient({ baseUrl: BASE, storage: fake.storage, fetchFn: fake.fetchFn, timeoutMs: 50 });
  await createApiAuthService(client, fake.storage).login('owner.a', 'correct-horse-battery');
  return { ...fake, network: createApiNetworkService(client), operator: createApiOperatorNetworkService(client) };
}

describe('мережа через сервер — усі маршрути', () => {
  it('власник: мережа, підсумок, журнал, експорт, правила знижки й копіювання', async () => {
    const t = await api({
      'GET /v1/network': [json(200, { id: 'n1', name: 'Мережа', venues: [] })],
      'GET /v1/network/analytics/summary?period=week': [json(200, { period: 'week', venues: [] })],
      'GET /v1/network/analytics/sales?from=2026-12-01&to=2026-12-29&cursor=c1&limit=20': [json(200, { items: [] })],
      'GET /v1/network/analytics/export?from=2026-12-01&to=2026-12-29': [{ status: 200, body: 'Точка;Дата' }],
      'GET /v1/network/closing-discount': [json(200, { items: [{ venue_id: 'p1', rule }] })],
      'POST /v1/network/closing-discount/copy': [json(200, { updated_venues_count: 2, rule })],
    });
    await expect(t.network.network()).resolves.toMatchObject({ id: 'n1' });
    await expect(t.network.summary('week')).resolves.toMatchObject({ period: 'week' });
    await expect(t.network.sales({ from: '2026-12-01', to: '2026-12-29', cursor: 'c1', limit: 20 })).resolves.toEqual({ items: [] });
    await expect(t.network.exportCsv('2026-12-01', '2026-12-29')).resolves.toContain('Точка');
    await expect(t.network.closingDiscounts()).resolves.toEqual([{ venue_id: 'p1', rule }]);
    await expect(t.network.copyClosingDiscount('p1')).resolves.toEqual({ updated_venues_count: 2, rule });
    expect(t.calls.at(-1)).toMatchObject({ method: 'POST', body: { from_venue_id: 'p1' } });
  });

  it('оператор: список, деталі, нова мережа, точки й власники', async () => {
    const t = await api({
      'GET /v1/platform/networks': [json(200, { items: [{ id: 'n1' }] })],
      'GET /v1/platform/networks/n1': [json(200, detail)],
      'POST /v1/platform/networks': [json(201, detail)],
      'DELETE /v1/platform/networks/n1/venues/v1': [json(200, detail)],
      'POST /v1/platform/networks/n1/owners': [json(201, ownerRow)],
      'POST /v1/platform/networks/n1/owners/o1/password': [{ status: 204 }],
      'POST /v1/platform/networks/n1/owners/o1/deactivate': [json(200, { ...ownerRow, is_active: false })],
    });
    await expect(t.operator.list()).resolves.toEqual([{ id: 'n1' }]);
    await expect(t.operator.get('n1')).resolves.toEqual(detail);
    await expect(t.operator.create('Мережа')).resolves.toEqual(detail);
    await expect(t.operator.removeVenue('n1', 'v1')).resolves.toEqual(detail);
    await expect(t.operator.addOwner('n1', { login: 'owner.a', display_name: 'Оксана', password: 'correct-horse-battery' })).resolves.toEqual(ownerRow);
    await expect(t.operator.resetOwnerPassword('n1', 'o1', 'correct-horse-battery')).resolves.toBeUndefined();
    await expect(t.operator.deactivateOwner('n1', 'o1')).resolves.toMatchObject({ is_active: false });
  });

  it('помилки сервера → коди мережі', async () => {
    const t = await api({
      'POST /v1/platform/networks': [json(400, { code: 'VALIDATION_FAILED', message: 'x' }), json(409, { code: 'VERSION_CONFLICT', message: 'x' })],
      'GET /v1/platform/networks/n1': [json(403, { code: 'FORBIDDEN', message: 'x' }), json(500, { code: 'INTERNAL', message: 'x' })],
      'POST /v1/platform/networks/n1/owners': [json(409, { code: 'LOGIN_TAKEN', message: 'x' })],
    });
    await expect(t.operator.create('')).rejects.toEqual(new NetworkError('VALIDATION'));
    await expect(t.operator.create('А')).rejects.toEqual(new NetworkError('VERSION_CONFLICT'));
    await expect(t.operator.get('n1')).rejects.toEqual(new NetworkError('FORBIDDEN'));
    await expect(t.operator.get('n1')).rejects.toEqual(new NetworkError('NETWORK'));
    await expect(t.operator.addOwner('n1', { login: 'owner.a', display_name: 'О', password: 'correct-horse-battery' })).rejects.toEqual(new NetworkError('LOGIN_TAKEN'));
  });
});

describe('демо-дані мережі', () => {
  it('власник: точки, підсумок за місяць, журнал з фільтрами, експорт, копіювання знижки', async () => {
    const s = createMockNetworkService({ delayMs: 0, now: NOW });
    const network = await s.network();
    expect(network.venues.length).toBeGreaterThan(1);
    const month = await s.summary('month');
    expect(month.recovered_revenue_minor).toBe(month.venues.reduce((sum, v) => sum + v.recovered_revenue_minor, 0));
    await expect(s.summary('week')).resolves.toMatchObject({ period: 'week' });
    const all = await s.sales({ from: '2026-12-29', to: '2026-12-29' });
    expect(all.items.length).toBeGreaterThan(0);
    const first = network.venues[0]!.id;
    const one = await s.sales({ from: '2026-12-29', to: '2026-12-29', venue_id: first });
    expect(one.items.every((i) => i.venue_id === first)).toBe(true);
    const redeemed = await s.sales({ from: '2026-12-29', to: '2026-12-29', state: 'redeemed' });
    expect(redeemed.items.every((i) => i.state === 'redeemed')).toBe(true);
    await expect(s.exportCsv('2026-12-01', '2026-12-29')).resolves.toContain('Точка;Дата');
    const rules = await s.closingDiscounts();
    const source = rules.find((r) => r.rule.enabled)!;
    const copied = await s.copyClosingDiscount(source.venue_id);
    expect(copied.updated_venues_count).toBe(network.venues.length - 1);
    expect((await s.closingDiscounts()).every((r) => JSON.stringify(r.rule) === JSON.stringify(source.rule))).toBe(true);
    await expect(s.copyClosingDiscount('nope')).rejects.toEqual(new NetworkError('NOT_FOUND'));
  });

  it('порожня мережа й збій звʼязку', async () => {
    const empty = createMockNetworkService({ delayMs: 0, empty: true, now: NOW });
    await expect(empty.sales({ from: '2026-12-29', to: '2026-12-29' })).resolves.toMatchObject({ items: [], days: [] });
    await expect(empty.summary('week')).resolves.toMatchObject({ recovered_revenue_minor: 0, venues: [] });
    await expect(createMockNetworkService({ delayMs: 0, fail: true }).network()).rejects.toEqual(new NetworkError('NETWORK'));
    await expect(createMockOperatorNetworkService({ delayMs: 0, fail: true }).list()).rejects.toEqual(new NetworkError('NETWORK'));
  });

  it('оператор: мережа, точки, власники', async () => {
    const s = createMockOperatorNetworkService({ delayMs: 0 });
    const created = await s.create('  Нова мережа  ');
    expect(created.name).toBe('Нова мережа');
    expect((await s.list()).map((n) => n.id)).toContain(created.id);
    const [free] = await s.freeVenues();
    const withVenue = await s.addVenue(created.id, free!.id);
    expect(withVenue.venues.map((v) => v.id)).toEqual([free!.id]);
    await expect(s.addVenue(created.id, free!.id)).rejects.toEqual(new NetworkError('VENUE_IN_OTHER_NETWORK'));
    await expect(s.removeVenue(created.id, free!.id)).resolves.toMatchObject({ venues: [] });
    await expect(s.removeVenue(created.id, free!.id)).rejects.toEqual(new NetworkError('NOT_FOUND'));
    expect((await s.freeVenues()).map((v) => v.id)).toContain(free!.id);
    await expect(s.get('nope')).rejects.toEqual(new NetworkError('NOT_FOUND'));

    const owner = await s.addOwner(created.id, { login: 'owner.new', display_name: 'Нова', password: 'correct-horse-battery' });
    await expect(s.addOwner(created.id, { login: 'owner.new', display_name: 'Нова', password: 'correct-horse-battery' })).rejects.toEqual(new NetworkError('LOGIN_TAKEN'));
    await expect(s.resetOwnerPassword(created.id, owner.id, 'correct-horse-battery')).resolves.toBeUndefined();
    await expect(s.deactivateOwner(created.id, owner.id)).resolves.toMatchObject({ is_active: false });
    await expect(s.resetOwnerPassword(created.id, owner.id, 'correct-horse-battery')).rejects.toEqual(new NetworkError('NOT_FOUND'));
    await expect(s.deactivateOwner(created.id, 'nope')).rejects.toEqual(new NetworkError('NOT_FOUND'));
    expect((await s.get(created.id)).owners).toHaveLength(1);
  });
});
