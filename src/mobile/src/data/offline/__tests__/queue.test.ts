import { createMemoryStorage } from '../../api/storage';
import { PickupError, type PickupRef, type Redemption, type RedeemOptions } from '../../pickup';
import { createConnectionStore } from '../connection';
import { createOfflineQueue, withOfflineRedeem, type QueuedRedeem } from '../queue';
import type { SnapshotScope } from '../snapshot';

const action = (n: number, extra: Partial<QueuedRedeem> = {}): QueuedRedeem => ({
  id: `00000000-0000-4000-8000-${n.toString().padStart(12, '0')}`,
  order_id: `11111111-0000-4000-8000-${n.toString().padStart(12, '0')}`,
  ref: { confirmation_code: 'K7Q-4M2' },
  handed_over_at: new Date(Date.UTC(2026, 11, 29, 12, n)).toISOString(),
  allow_late: false,
  lot_name: 'Сет «Круасан + кава» з дуже довгою назвою, щоб перевірити розмір запису',
  quantity: 2,
  ...extra,
});

describe('черга видач на телефоні (PRD 8, FR-8.11–8.13)', () => {
  function setup() {
    const storage = createMemoryStorage();
    let scope: SnapshotScope | null = { login: 'cashier.olena', venueId: 'venue-1' };
    const queue = createOfflineQueue(storage, () => scope);
    return { storage, queue, switchTo: (s: SnapshotScope | null) => (scope = s) };
  }

  it('дія зберігається з ключем дії, замовленням, часом видачі й дозволом на запізнення — і переживає перезапуск', async () => {
    const t = setup();
    await t.queue.add(action(1, { allow_late: true }));
    const again = createOfflineQueue(t.storage, () => ({ login: 'cashier.olena', venueId: 'venue-1' }));
    expect(await again.list()).toEqual([action(1, { allow_late: true })]);
  });

  it('порядок — від найстарішої видачі; видалення прибирає лише одну дію', async () => {
    const t = setup();
    await t.queue.add(action(2));
    await t.queue.add(action(1));
    await t.queue.add(action(3));
    expect((await t.queue.list()).map((a) => a.id)).toEqual([action(1).id, action(2).id, action(3).id]);
    await t.queue.remove(action(2).id);
    expect((await t.queue.list()).map((a) => a.id)).toEqual([action(1).id, action(3).id]);
    expect(await t.queue.count()).toBe(2);
  });

  it('20 дій — кожен запис у сховищі менший за 2 КБ (межа захищеного сховища телефона)', async () => {
    const t = setup();
    for (let i = 1; i <= 20; i += 1) await t.queue.add(action(i));
    expect(await t.queue.count()).toBe(20);
    for (const value of Object.values(t.storage.dump())) expect(new TextEncoder().encode(value).length).toBeLessThan(2048);
  });

  it('ключі сховища не містять логіна й складаються з безпечних символів', async () => {
    const t = setup();
    await t.queue.add(action(1));
    for (const key of Object.keys(t.storage.dump())) {
      expect(key).toMatch(/^[A-Za-z0-9._-]+$/);
      expect(key).not.toContain('olena');
    }
  });

  it('черга належить парі (людина, заклад): інша пара її не бачить, власник — бачить знову', async () => {
    const t = setup();
    await t.queue.add(action(1));
    t.switchTo({ login: 'cashier.taras', venueId: 'venue-1' });
    expect(await t.queue.list()).toEqual([]);
    t.switchTo(null);
    expect(await t.queue.count()).toBe(0);
    t.switchTo({ login: 'cashier.olena', venueId: 'venue-1' });
    expect(await t.queue.count()).toBe(1);
  });

  it('повторне додавання тієї самої дії не дублює її', async () => {
    const t = setup();
    await t.queue.add(action(1));
    await t.queue.add(action(1));
    expect(await t.queue.count()).toBe(1);
  });

  it('сповіщає підписників про зміну черги', async () => {
    const t = setup();
    const listener = jest.fn();
    t.queue.subscribe(listener);
    await t.queue.add(action(1));
    await t.queue.remove(action(1).id);
    expect(listener).toHaveBeenCalledTimes(2);
  });
});

describe('видача без звʼязку стає в чергу (FR-8.11)', () => {
  const order = { lot_name: 'Сет', quantity: 2, confirmation_code: 'K7Q-4M2' };

  function setup(fail: 'NETWORK' | 'TOKEN_NOT_FOUND' | null) {
    const connection = createConnectionStore();
    const queue = createOfflineQueue(createMemoryStorage(), () => ({ login: 'cashier.olena', venueId: 'venue-1' }));
    const online: Redemption = { order_id: 'o-1', confirmation_code: 'K7Q-4M2', lot_name: 'Сет', quantity: 2, redeemed_at: '2026-12-29T12:00:00.000Z', late: false };
    const service = {
      lookup: jest.fn(),
      redeem: jest.fn(async (_ref: PickupRef, _o?: RedeemOptions) => {
        if (fail === null) return online;
        if (fail === 'NETWORK') connection.report('offline');
        throw new PickupError(fail);
      }),
    };
    const wrapped = withOfflineRedeem(service, queue, connection, () => new Date('2026-12-29T14:12:00.000Z'));
    return { wrapped, queue, online };
  }

  it('онлайн — відповідь сервера, черга порожня', async () => {
    const t = setup(null);
    await expect(t.wrapped.redeem({ confirmation_code: 'K7Q-4M2' }, { orderId: 'o-1', clientActionId: 'a-1', order })).resolves.toBe(t.online);
    expect(await t.queue.count()).toBe(0);
  });

  it('без звʼязку — дія в черзі з тим самим ключем, часом видачі й дозволом на запізнення; результат позначено «у черзі»', async () => {
    const t = setup('NETWORK');
    const result = await t.wrapped.redeem({ confirmation_code: 'K7Q-4M2' }, { orderId: 'o-1', clientActionId: 'a-1', allowLate: true, order });
    expect(result).toEqual({ order_id: 'o-1', confirmation_code: 'K7Q-4M2', lot_name: 'Сет', quantity: 2, redeemed_at: '2026-12-29T14:12:00.000Z', late: true, queued: true });
    expect(await t.queue.list()).toEqual([
      { id: 'a-1', order_id: 'o-1', ref: { confirmation_code: 'K7Q-4M2' }, handed_over_at: '2026-12-29T14:12:00.000Z', allow_late: true, lot_name: 'Сет', quantity: 2 },
    ]);
  });

  it('без замовлення чи ключа дії в черзу не ставимо — помилка мережі як є', async () => {
    const t = setup('NETWORK');
    await expect(t.wrapped.redeem({ confirmation_code: 'K7Q-4M2' })).rejects.toEqual(new PickupError('NETWORK'));
    expect(await t.queue.count()).toBe(0);
  });

  it('помилка сервера (звʼязок є) — як є, без черги', async () => {
    const t = setup('TOKEN_NOT_FOUND');
    await expect(t.wrapped.redeem({ confirmation_code: 'K7Q-4M2' }, { orderId: 'o-1', clientActionId: 'a-1', order })).rejects.toEqual(new PickupError('TOKEN_NOT_FOUND'));
    expect(await t.queue.count()).toBe(0);
  });
});

describe('видане з черги не видається вдруге (PRD 8, FR-8.11, рецензія)', () => {
  it('пошук замовлення, що вже в черзі, повертає «видано» з часом видачі — і онлайн, і без звʼязку', async () => {
    const { withOfflineLookup } = jest.requireActual<typeof import('../check')>('../check');
    const connection = createConnectionStore();
    const queue = createOfflineQueue(createMemoryStorage(), () => ({ login: 'cashier.olena', venueId: 'venue-1' }));
    const preview = { order_id: 'o-1', confirmation_code: 'K7Q-4M2', status: 'awaiting_pickup', redeemed_at: null } as never;
    const service = { lookup: jest.fn(async (_ref: PickupRef) => preview), redeem: jest.fn() };
    const wrapped = withOfflineLookup(service, async () => preview, connection, queue);
    await expect(wrapped.lookup({ confirmation_code: 'K7Q-4M2' })).resolves.toMatchObject({ status: 'awaiting_pickup' });
    await queue.add({ id: 'a-1', order_id: 'o-1', ref: { confirmation_code: 'K7Q-4M2' }, handed_over_at: '2026-12-29T12:12:00.000Z', allow_late: false, lot_name: 'Сет', quantity: 2 });
    await expect(wrapped.lookup({ confirmation_code: 'K7Q-4M2' })).resolves.toMatchObject({ status: 'picked_up', redeemed_at: '2026-12-29T12:12:00.000Z' });
  });
});
