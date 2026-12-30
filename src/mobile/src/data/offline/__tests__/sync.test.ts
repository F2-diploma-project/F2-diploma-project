import AsyncStorage from '@react-native-async-storage/async-storage';
import { createMemoryStorage } from '../../api/storage';
import { attentionText, createAttentionLog } from '../attention';
import { createConnectionStore } from '../connection';
import { createOfflineQueue, type QueuedRedeem } from '../queue';
import { createSync, type SendResult } from '../sync';

const at = (h: number, m: number) => new Date(2026, 11, 29, h, m).toISOString();
const action = (n: number): QueuedRedeem => ({
  id: `act-${n}`,
  order_id: `order-${n}`,
  ref: { confirmation_code: 'K7Q-4M2' },
  handed_over_at: at(14, 10 + n),
  allow_late: false,
  lot_name: 'Сет «Круасан + кава»',
  quantity: 2,
});

describe('відправка черги (PRD 8, FR-8.14–8.17, FR-8.24)', () => {
  let now: number;

  async function setup(replies: SendResult[], count = 1) {
    await AsyncStorage.clear();
    now = new Date(2026, 11, 29, 15, 0).getTime();
    const scope = () => ({ login: 'cashier.olena', venueId: 'venue-1' });
    const queue = createOfflineQueue(createMemoryStorage(), scope);
    const attention = createAttentionLog(AsyncStorage, scope);
    const connection = createConnectionStore();
    for (let i = 1; i <= count; i += 1) await queue.add(action(i));
    const sent: string[] = [];
    const send = jest.fn(async (a: QueuedRedeem) => {
      sent.push(a.id);
      return replies.shift() ?? { kind: 'ok' as const };
    });
    const sync = createSync({ queue, attention, send, connection, now: () => now });
    return { queue, attention, sync, sent, send, connection };
  }

  it('200 — дії немає в черзі, журнал порожній; відправка від найстарішої', async () => {
    const t = await setup([{ kind: 'ok' }, { kind: 'ok' }], 2);
    await t.sync.run();
    expect(t.sent).toEqual(['act-1', 'act-2']);
    expect(await t.queue.count()).toBe(0);
    expect(await t.attention.list()).toEqual([]);
  });

  it('мережа / 5xx — дія лишається, відправку зупинено до наступного разу', async () => {
    const t = await setup([{ kind: 'retry' }], 2);
    await t.sync.run();
    expect(t.sent).toEqual(['act-1']);
    expect(await t.queue.count()).toBe(2);
    expect(await t.attention.list()).toEqual([]);
  });

  it('429 — дія лишається, відправку відкладено до часу з відповіді', async () => {
    const t = await setup([{ kind: 'wait', seconds: 30 }]);
    await t.sync.run();
    await t.sync.run();
    expect(t.sent).toEqual(['act-1']);
    now += 31_000;
    await t.sync.run();
    expect(t.sent).toEqual(['act-1', 'act-1']);
    expect(await t.queue.count()).toBe(0);
  });

  it('сесія спливла — дія лишається для повторного входу', async () => {
    const t = await setup([{ kind: 'session' }]);
    await t.sync.run();
    expect(await t.queue.count()).toBe(1);
  });

  it.each([
    [{ kind: 'conflict', reason: 'used', at: at(14, 10) } as const, 'Це замовлення вже видав інший співробітник о 14:10. Вашу видачу о 14:11 не зараховано.'],
    [{ kind: 'conflict', reason: 'refunded', at: null } as const, 'Замовлення повернено покупцеві. Видачу о 14:11 не зараховано.'],
    [{ kind: 'conflict', reason: 'window', at: at(14, 0) } as const, 'Вікно видачі закінчилося о 14:00. Видачу о 14:11 не зараховано.'],
    [{ kind: 'conflict', reason: 'stale', at: null } as const, 'Видачу не вдалося відправити вчасно. Видачу о 14:11 не зараховано. Зверніться до адміністратора.'],
    [{ kind: 'conflict', reason: 'other', at: null } as const, 'Сервер не прийняв видачу. Видачу о 14:11 не зараховано. Зверніться до адміністратора.'],
  ])('відмова %o — дії немає в черзі, у журналі запис із текстом і часом, без коду', async (reply, text) => {
    const t = await setup([reply]);
    await t.sync.run();
    expect(await t.queue.count()).toBe(0);
    const [entry] = await t.attention.list();
    expect(attentionText(entry)).toBe(text);
    expect(entry).toMatchObject({ lot_name: 'Сет «Круасан + кава»', quantity: 2 });
    expect(JSON.stringify(entry)).not.toContain('K7Q');
  });

  it('«Зрозуміло» прибирає запис; журнал переживає перезапуск', async () => {
    const t = await setup([{ kind: 'conflict', reason: 'other', at: null }]);
    await t.sync.run();
    const again = createAttentionLog(AsyncStorage, () => ({ login: 'cashier.olena', venueId: 'venue-1' }));
    const [entry] = await again.list();
    await again.dismiss(entry.id);
    expect(await t.attention.list()).toEqual([]);
  });

  it('стан: «відправляємо N» під час відправки, потім «усе відправлено»', async () => {
    const t = await setup([], 2);
    const seen: string[] = [];
    t.sync.subscribe(() => {
      const s = t.sync.status();
      seen.push(`${s.phase}:${s.pending}`);
    });
    await t.sync.run();
    expect(seen[0]).toBe('sending:2');
    expect(seen.at(-1)).toBe('done:0');
  });

  it('звʼязок повернувся — відправка починається сама; два запуски одночасно не дублюють запити', async () => {
    const t = await setup([], 1);
    const off = t.sync.start();
    await Promise.all([t.sync.run(), t.sync.run()]);
    expect(t.sent).toEqual(['act-1']);
    await t.queue.add(action(2));
    t.connection.report('online');
    await new Promise((r) => setTimeout(r, 0));
    await t.sync.run();
    expect(t.sent).toEqual(['act-1', 'act-2']);
    off();
  });
});

describe('відправка не змішує людей і заклади (рецензія, FR-8.16)', () => {
  it('заклад змінився під час відправки — дію не прибрано й не перенесено в журнал', async () => {
    await AsyncStorage.clear();
    let scope: { login: string; venueId: string } | null = { login: 'cashier.olena', venueId: 'venue-1' };
    const queue = createOfflineQueue(createMemoryStorage(), () => scope);
    const attention = createAttentionLog(AsyncStorage, () => scope);
    await queue.add(action(1));
    const sync = createSync({
      queue,
      attention,
      connection: createConnectionStore(),
      scope: () => scope,
      send: async () => {
        scope = { login: 'cashier.olena', venueId: 'venue-2' };
        return { kind: 'conflict', reason: 'other', at: null };
      },
    });
    await sync.run();
    scope = { login: 'cashier.olena', venueId: 'venue-1' };
    expect(await queue.count()).toBe(1);
    expect(await attention.list()).toEqual([]);
  });

  it('збій після відправки показує справжню кількість видач у черзі, а не «нічого не чекає»', async () => {
    const scope = () => ({ login: 'cashier.olena', venueId: 'venue-1' });
    const queue = createOfflineQueue(createMemoryStorage(), scope);
    await queue.add(action(1));
    await queue.add(action(2));
    jest.spyOn(queue, 'remove').mockRejectedValueOnce(new Error('storage'));
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    const sync = createSync({ queue, attention: createAttentionLog(AsyncStorage, scope), connection: createConnectionStore(), send: async () => ({ kind: 'ok' }), scope });
    await sync.run();
    expect(warn).toHaveBeenCalledWith('[offline.sync_failed] storage');
    warn.mockRestore();
    expect(sync.status()).toEqual({ phase: 'idle', pending: 2 });
  });

  it('збій сховища не лишає «відправляємо» назавжди', async () => {
    const queue = { list: async () => Promise.reject(new Error('storage')) } as unknown as Parameters<typeof createSync>[0]['queue'];
    const sync = createSync({ queue, attention: createAttentionLog(AsyncStorage, () => null), connection: createConnectionStore(), send: async () => ({ kind: 'ok' }) });
    await expect(sync.run()).resolves.toBeUndefined();
    expect(sync.status().phase).toBe('idle');
  });
});

describe('копія позначає видане лише після прийнятої видачі (повторна рецензія)', () => {
  it.each([
    [{ kind: 'ok' } as SendResult, true],
    [{ kind: 'conflict', reason: 'used', at: null } as SendResult, true],
    [{ kind: 'conflict', reason: 'window', at: null } as SendResult, false],
    [{ kind: 'conflict', reason: 'other', at: null } as SendResult, false],
  ])('%o → позначити: %s', async (reply, marked) => {
    await AsyncStorage.clear();
    const scope = () => ({ login: 'cashier.olena', venueId: 'venue-1' });
    const queue = createOfflineQueue(createMemoryStorage(), scope);
    await queue.add(action(1));
    const onGivenOut = jest.fn(async () => undefined);
    const sync = createSync({ queue, attention: createAttentionLog(AsyncStorage, scope), connection: createConnectionStore(), send: async () => reply, onGivenOut });
    await sync.run();
    expect(onGivenOut).toHaveBeenCalledTimes(marked ? 1 : 0);
  });
});

