import { compareTrend, bestDay, trendRange, weekdayName } from '../analytics';
import { createMockBackend } from '../mockStore';
import { DEFAULT_NOTIFICATIONS, loadNotificationPrefs } from '../settings';

describe('меню (заглушка)', () => {
  it('категорії й позиції як у GET /v1/venue/categories і /v1/venue/menu-items', async () => {
    const backend = createMockBackend({ delayMs: 0 });
    const categories = await backend.menu.categories();
    expect(categories.map((c) => c.name)).toEqual(['Випічка', 'Напої', 'Набори']);
    const items = await backend.menu.list();
    expect(items.length).toBeGreaterThan(4);
    for (const item of items) {
      expect(item).toEqual(expect.objectContaining({ id: expect.any(String), name: expect.any(String), category_id: expect.any(String), base_price_minor: expect.any(Number), allergens: expect.any(Array) }));
    }
  });

  it('фільтр за категорією (category_id)', async () => {
    const backend = createMockBackend({ delayMs: 0 });
    const [, drinks] = await backend.menu.categories();
    const items = await backend.menu.list(drinks.id);
    expect(items.length).toBeGreaterThan(0);
    expect(items.every((i) => i.category_id === drinks.id)).toBe(true);
  });

  it('зміна алергенів зберігається, а позиція з каси не змінює назву й ціну', async () => {
    const backend = createMockBackend({ delayMs: 0 });
    const croissant = (await backend.menu.list()).find((i) => i.source === 'pos');
    if (!croissant) throw new Error('немає позиції з каси');
    const saved = await backend.menu.update(croissant.id, { version: croissant.version, allergens: ['gluten'] });
    expect(saved.allergens).toEqual(['gluten']);
    await expect(backend.menu.update(croissant.id, { version: saved.version, name: 'Інша назва' })).rejects.toMatchObject({ code: 'READ_ONLY' });
  });

  it('позицію, додану вручну, можна змінити повністю', async () => {
    const backend = createMockBackend({ delayMs: 0 });
    const manual = (await backend.menu.list()).find((i) => i.source === 'manual');
    if (!manual) throw new Error('немає позиції, доданої вручну');
    const saved = await backend.menu.update(manual.id, { version: manual.version, name: 'Лимонад м’ятний', base_price_minor: 7000 });
    expect(saved).toEqual(expect.objectContaining({ name: 'Лимонад м’ятний', base_price_minor: 7000 }));
    expect((await backend.menu.get(manual.id)).name).toBe('Лимонад м’ятний');
  });

  it('зміна зі старою версією — VERSION_CONFLICT, як на сервері', async () => {
    const backend = createMockBackend({ delayMs: 0 });
    const manual = (await backend.menu.list()).find((i) => i.source === 'manual');
    if (!manual) throw new Error('немає позиції, доданої вручну');
    const saved = await backend.menu.update(manual.id, { version: manual.version, base_price_minor: 7000 });
    expect(saved.version).toBe(manual.version + 1);
    await expect(backend.menu.update(manual.id, { version: manual.version, base_price_minor: 7500 })).rejects.toMatchObject({ code: 'VERSION_CONFLICT' });
  });

  it('каса не підключена → меню порожнє', async () => {
    const backend = createMockBackend({ delayMs: 0, pos: 'none' });
    expect(await backend.menu.list()).toEqual([]);
    expect(await backend.pos.get()).toBeNull();
  });

  it('стан каси: Poster підключено, імпорт о 21:00, ключа у відповіді немає', async () => {
    const conn = await createMockBackend({ delayMs: 0 }).pos.get();
    expect(conn).toMatchObject({ provider: 'poster', account: 'pekarnia-zhyto', import_time: '21:00' });
    expect(conn).not.toHaveProperty('token');
  });

  it('каса: підключення, налаштування, імпорт і відключення', async () => {
    const backend = createMockBackend({ delayMs: 0, pos: 'none' });
    await expect(backend.pos.importNow()).rejects.toMatchObject({ code: 'VALIDATION' });
    await expect(backend.pos.connect({ account: 'a', token: 'wrong' })).rejects.toMatchObject({ code: 'TOKEN_REJECTED' });
    await expect(backend.pos.connect({ account: ' kavarnia ', token: 'k' })).resolves.toMatchObject({ account: 'kavarnia' });
    await expect(backend.pos.updateSettings({ publish_immediately: false })).resolves.toMatchObject({ publish_immediately: false, version: 2 });
    const { id } = await backend.pos.importNow();
    expect((await backend.pos.listImports())[0]).toMatchObject({ id, trigger: 'manual' });
    await backend.pos.disconnect();
    expect(await backend.pos.get()).toBeNull();
    await expect(backend.pos.disconnect()).rejects.toMatchObject({ code: 'VALIDATION' });
  });
});

describe('аналітика (заглушка)', () => {
  const now = new Date('2026-12-04T20:05:00');

  it('динаміка: дні від from до to включно, без пропусків', async () => {
    const backend = createMockBackend({ delayMs: 0, now: () => now });
    const range = trendRange('week', now);
    expect(range).toEqual({ from: '2026-11-21', to: '2026-12-04' });
    const trend = await backend.analytics.salesTrend(range.from, range.to);
    expect(trend.points).toHaveLength(14);
    expect(trend.points[0].date).toBe('2026-11-21');
    expect(trend.points[13].date).toBe('2026-12-04');
  });

  it('підсумок тижня збігається з сумою останніх 7 днів динаміки', async () => {
    const backend = createMockBackend({ delayMs: 0, now: () => now });
    const summary = await backend.analytics.summary('week');
    const trend = await backend.analytics.salesTrend('2026-11-28', '2026-12-04');
    expect(summary.recovered_revenue_minor).toBe(trend.points.reduce((s, p) => s + p.revenue_minor, 0));
    expect(summary.saved_items_count).toBe(trend.points.reduce((s, p) => s + p.items_count, 0));
    expect(summary.currency).toBe('UAH');
  });

  it('ще немає продажів → нулі', async () => {
    const backend = createMockBackend({ delayMs: 0, now: () => now, sales: 'none' });
    const summary = await backend.analytics.summary('month');
    expect(summary.recovered_revenue_minor).toBe(0);
    expect(summary.saved_items_count).toBe(0);
  });

  it('період довший за 90 діб — помилка, як в API', async () => {
    const backend = createMockBackend({ delayMs: 0, now: () => now });
    await expect(backend.analytics.salesTrend('2026-01-01', '2026-12-04')).rejects.toBeTruthy();
  });

  it('порівняння з попереднім періодом і найкращий день', () => {
    const points = [
      { date: '2026-11-30', revenue_minor: 100_00, items_count: 2 },
      { date: '2026-12-01', revenue_minor: 100_00, items_count: 2 },
      { date: '2026-12-02', revenue_minor: 120_00, items_count: 3 },
      { date: '2026-12-03', revenue_minor: 80_00, items_count: 3 },
    ];
    expect(compareTrend(points, 2)).toEqual({ revenuePercent: 0, itemsDelta: 2 });
    expect(compareTrend([{ date: '2026-12-01', revenue_minor: 0, items_count: 0 }, { date: '2026-12-02', revenue_minor: 50_00, items_count: 1 }], 1)).toEqual({ revenuePercent: null, itemsDelta: 1 });
    expect(bestDay(points.slice(2))).toEqual(points[2]);
    expect(weekdayName('2026-12-04')).toBe('п’ятниця');
  });
});

describe('сповіщення адміністратора', () => {
  it('третій перемикач «Помилки імпорту з каси» увімкнено за замовчуванням', async () => {
    expect(DEFAULT_NOTIFICATIONS.importErrors).toBe(true);
    expect((await loadNotificationPrefs()).importErrors).toBe(true);
  });
});
