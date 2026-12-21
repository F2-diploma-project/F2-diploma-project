import { createApiClient } from '../api/client';
import { createApiAnalyticsService } from '../api/data';
import { createFakeApi, json, tokenPair } from '../__fixtures__/fakeApi';

const BASE = 'http://api.test';

const summaryBody = {
  period: 'week',
  from: '2026-12-14T22:00:00.000Z',
  to: '2026-12-21T10:00:00.000Z',
  recovered_revenue_minor: 12000,
  saved_items_count: 3,
  currency: 'UAH',
  generated_at: '2026-12-21T10:00:00.000Z',
  cached: false,
};

async function setup(routes: Parameters<typeof createFakeApi>[0]) {
  const fake = createFakeApi({ 'POST /v1/auth/login': [json(200, tokenPair(1))], ...routes });
  const client = createApiClient({ baseUrl: BASE, storage: fake.storage, fetchFn: fake.fetchFn, timeoutMs: 50 });
  await client.login('admin.iryna', 'correct-horse-battery');
  return { ...fake, requests: () => fake.calls.slice(1), analytics: createApiAnalyticsService(client) };
}

describe('аналітика через бекенд', () => {
  it('показники за період беруться з сервера', async () => {
    const t = await setup({ 'GET /v1/venue/analytics/summary?period=week': [json(200, summaryBody)] });
    await expect(t.analytics.summary('week')).resolves.toEqual(summaryBody);
    expect(t.requests()[0].headers.Authorization).toBe('Bearer access-1');
  });

  it('динаміка продажів — за днями з сервера', async () => {
    const trend = { from: '2026-12-08', to: '2026-12-21', currency: 'UAH', points: [{ date: '2026-12-21', revenue_minor: 4500, items_count: 1 }] };
    const t = await setup({ 'GET /v1/venue/analytics/sales-trend?from=2026-12-08&to=2026-12-21': [json(200, trend)] });
    await expect(t.analytics.salesTrend('2026-12-08', '2026-12-21')).resolves.toEqual(trend);
  });

  it('помилку сервера передає екрану', async () => {
    const t = await setup({ 'GET /v1/venue/analytics/summary?period=day': [json(500, { code: 'INTERNAL_ERROR', message: 'x' })] });
    await expect(t.analytics.summary('day')).rejects.toBeDefined();
  });
});
