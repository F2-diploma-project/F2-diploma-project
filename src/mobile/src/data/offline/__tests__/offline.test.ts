import AsyncStorage from '@react-native-async-storage/async-storage';
import { createApiClient } from '../../api/client';
import { createFakeApi, json, tokenPair } from '../../__fixtures__/fakeApi';
import { createConnectionStore } from '../connection';
import { createSnapshotStore, scopeKey, withOffline } from '../snapshot';

const BASE = 'http://api.test';

describe('стан звʼязку (PRD 8, FR-8.2)', () => {
  it('клієнт повідомляє: мережева помилка — offline, будь-яка відповідь сервера — online', async () => {
    const fake = createFakeApi({ 'POST /v1/auth/login': [json(200, tokenPair(1))], 'GET /v1/venue/me': ['offline', json(500, { code: 'INTERNAL_ERROR', message: 'x' })] });
    const client = createApiClient({ baseUrl: BASE, storage: fake.storage, fetchFn: fake.fetchFn, timeoutMs: 50 });
    const states: string[] = [];
    client.onNetworkState((s) => states.push(s));
    await client.login('admin.maria', 'pw');
    await expect(client.get('/v1/venue/me')).rejects.toMatchObject({ code: 'NETWORK' });
    await expect(client.get('/v1/venue/me')).rejects.toMatchObject({ code: 'INTERNAL_ERROR' });
    expect(states).toEqual(['online', 'offline', 'online']);
  });

  it('сховище стану памʼятає час останньої успішної відповіді й сповіщає підписників', () => {
    let now = new Date('2026-12-29T12:05:00.000Z');
    const store = createConnectionStore(() => now);
    const seen: string[] = [];
    const off = store.subscribe(() => seen.push(store.state()));
    store.report('online');
    now = new Date('2026-12-29T12:30:00.000Z');
    store.report('offline');
    off();
    store.report('online');
    expect(seen).toEqual(['online', 'offline']);
    expect(store.lastSyncAt()).toBe('2026-12-29T12:30:00.000Z');
  });

  it('повторне те саме повідомлення не будить підписників, а час синхронізації оновлює', () => {
    let now = new Date('2026-12-29T12:00:00.000Z');
    const store = createConnectionStore(() => now);
    const listener = jest.fn();
    store.report('online');
    store.subscribe(listener);
    now = new Date('2026-12-29T12:10:00.000Z');
    store.report('online');
    expect(listener).toHaveBeenCalledTimes(1);
    expect(store.lastSyncAt()).toBe('2026-12-29T12:10:00.000Z');
  });
});

describe('копія даних на телефоні (PRD 8, FR-8.1, FR-8.3)', () => {
  beforeEach(async () => {
    await AsyncStorage.clear();
  });

  it('ключ копії — окремий для кожної пари (людина, заклад) і складається лише з безпечних символів', () => {
    const a = scopeKey('cashier.olena', 'venue-1');
    expect(a).toMatch(/^[a-z0-9]+$/);
    expect(scopeKey('cashier.olena', 'venue-2')).not.toBe(a);
    expect(scopeKey('cashier.taras', 'venue-1')).not.toBe(a);
    expect(scopeKey('cashier.olena', 'venue-1')).toBe(a);
  });

  function setup() {
    let now = new Date('2026-12-29T12:05:00.000Z');
    const connection = createConnectionStore(() => now);
    const snapshots = createSnapshotStore(AsyncStorage, () => now);
    snapshots.setScope({ login: 'cashier.olena', venueId: 'venue-1' });
    let online = true;
    const calls: string[] = [];
    const service = {
      async list(status: string) {
        calls.push(status);
        if (!online) {
          connection.report('offline');
          throw new Error('NETWORK');
        }
        connection.report('online');
        return [{ id: `lot-${status}`, fiscal_receipt: { secret: true } }];
      },
      async publish(id: string) {
        if (!online) throw new Error('NETWORK');
        return id;
      },
    };
    const wrapped = withOffline(service, { list: (status) => `lots.list.${status}` }, { connection, snapshots, strip: ['fiscal_receipt'] });
    return { wrapped, calls, connection, snapshots, goOffline: () => (online = false), later: () => (now = new Date('2026-12-29T13:00:00.000Z')) };
  }

  it('онлайн — відповідь як є, і копія зберігається без зайвих полів', async () => {
    const t = setup();
    await expect(t.wrapped.list('active')).resolves.toEqual([{ id: 'lot-active', fiscal_receipt: { secret: true } }]);
    const saved = await t.snapshots.load('lots.list.active');
    expect(saved).toEqual({ data: [{ id: 'lot-active' }], savedAt: '2026-12-29T12:05:00.000Z' });
  });

  it('без звʼязку — збережена копія; без копії — та сама помилка', async () => {
    const t = setup();
    await t.wrapped.list('active');
    t.goOffline();
    t.later();
    await expect(t.wrapped.list('active')).resolves.toEqual([{ id: 'lot-active' }]);
    await expect(t.wrapped.list('draft')).rejects.toThrow('NETWORK');
    expect(t.connection.state()).toBe('offline');
  });

  it('помилка сервера (звʼязок є) не підміняється копією', async () => {
    const t = setup();
    await t.wrapped.list('active');
    const failing = withOffline(
      { list: async (_s: string) => Promise.reject(new Error('FORBIDDEN')) },
      { list: (s) => `lots.list.${s}` },
      { connection: t.connection, snapshots: t.snapshots },
    );
    await expect(failing.list('active')).rejects.toThrow('FORBIDDEN');
  });

  it('дії, яких немає в переліку, працюють як були — без копії', async () => {
    const t = setup();
    t.goOffline();
    await expect(t.wrapped.publish('lot-1')).rejects.toThrow('NETWORK');
  });

  it('копія іншої людини чи закладу не видна; вихід стирає копію лише своєї пари', async () => {
    const t = setup();
    await t.wrapped.list('active');
    t.snapshots.setScope({ login: 'cashier.olena', venueId: 'venue-2' });
    expect(await t.snapshots.load('lots.list.active')).toBeNull();
    t.snapshots.setScope({ login: 'cashier.olena', venueId: 'venue-1' });
    expect(await t.snapshots.load('lots.list.active')).not.toBeNull();
    await t.snapshots.clearScope();
    expect(await t.snapshots.load('lots.list.active')).toBeNull();
  });

  it('без обраного закладу копія не пишеться й не читається', async () => {
    const t = setup();
    t.snapshots.setScope(null);
    await t.wrapped.list('active');
    t.goOffline();
    await expect(t.wrapped.list('active')).rejects.toThrow('NETWORK');
  });
});

describe('зміна копії без зміни часу (рецензія)', () => {
  it('patch змінює дані, але «дані від» лишається тим самим', async () => {
    await AsyncStorage.clear();
    let now = new Date('2026-12-29T12:00:00.000Z');
    const snapshots = createSnapshotStore(AsyncStorage, () => now);
    snapshots.setScope({ login: 'cashier.olena', venueId: 'venue-1' });
    await snapshots.save('orders.list', [{ order_id: 'o-1', status: 'awaiting_pickup' }]);
    now = new Date('2026-12-29T13:00:00.000Z');
    await snapshots.patch<{ order_id: string; status: string }[]>('orders.list', (l) => l.map((o) => ({ ...o, status: 'picked_up' })));
    expect(await snapshots.load('orders.list')).toEqual({ data: [{ order_id: 'o-1', status: 'picked_up' }], savedAt: '2026-12-29T12:00:00.000Z' });
  });

  it('пошкоджений запис — як відсутній', async () => {
    await AsyncStorage.clear();
    const snapshots = createSnapshotStore(AsyncStorage);
    snapshots.setScope({ login: 'cashier.olena', venueId: 'venue-1' });
    await snapshots.save('lots.counts', 1);
    const [key] = (await AsyncStorage.getAllKeys()).filter((k) => k.endsWith('lots.counts'));
    await AsyncStorage.setItem(key, '{broken');
    expect(await snapshots.load('lots.counts')).toBeNull();
  });
});
