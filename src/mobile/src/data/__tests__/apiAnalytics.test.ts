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

  it('журнал: період, фільтр стану й наступна сторінка — у запиті', async () => {
    const page = { from: '2026-12-15', to: '2026-12-21', currency: 'UAH', totals: { orders_count: 0, items_count: 0, revenue_minor: 0, redeemed_items_count: 0, not_picked_up_count: 0 }, days: [], items: [], next_cursor: null };
    const t = await setup({ 'GET /v1/venue/analytics/sales?from=2026-12-15&to=2026-12-21&state=not_picked_up&cursor=abc': [json(200, page)] });
    await expect(t.analytics.sales({ from: '2026-12-15', to: '2026-12-21', state: 'not_picked_up', cursor: 'abc' })).resolves.toEqual(page);
  });

  it('звіт за зміну: без дати — сьогодні, з датою — того дня', async () => {
    const report = { date: '2026-12-20', currency: 'UAH', generated_at: 'x', totals: {}, items: [] };
    const t = await setup({ 'GET /v1/venue/analytics/shift-report': [json(200, { ...report, date: '2026-12-21' })], 'GET /v1/venue/analytics/shift-report?date=2026-12-20': [json(200, report)] });
    await expect(t.analytics.shiftReport()).resolves.toMatchObject({ date: '2026-12-21' });
    await expect(t.analytics.shiftReport('2026-12-20')).resolves.toEqual(report);
  });

  it('експорт повертає текст файла CSV', async () => {
    const csv = 'Дата;Час\r\n2026-12-21;19:42\r\n';
    const t = await setup({ 'GET /v1/venue/analytics/export?from=2026-12-15&to=2026-12-21': [json(200, csv)] });
    await expect(t.analytics.exportCsv('2026-12-15', '2026-12-21')).resolves.toBe(csv);
  });

  it('помилку сервера передає екрану', async () => {
    const t = await setup({ 'GET /v1/venue/analytics/summary?period=day': [json(500, { code: 'INTERNAL_ERROR', message: 'x' })] });
    await expect(t.analytics.summary('day')).rejects.toBeDefined();
  });
});
