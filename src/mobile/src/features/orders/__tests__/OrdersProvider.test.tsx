import { act, renderHook } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { AppState, type AppStateStatus } from 'react-native';
import type { OrdersService, VenueOrder } from '../../../data/orders';
import { OrdersProvider, useOrders } from '../OrdersProvider';

const order = (id: string, extra: Partial<VenueOrder> = {}): VenueOrder => ({
  order_id: id,
  lot_name: `Лот ${id}`,
  photo: null,
  quantity: 1,
  unit_price_minor: 5000,
  total_minor: 5000,
  currency: 'UAH',
  pickup_from: '2026-12-15T15:00:00.000Z',
  pickup_to: '2026-12-15T17:00:00.000Z',
  purchased_at: '2026-12-15T14:00:00.000Z',
  status: 'awaiting_pickup',
  redeemed_at: null,
  refunded_at: null,
  today: true,
  expired: false, offline_check: null,
  ...extra,
});

/** Сервіс, чию відповідь тест змінює між тіками. */
function fakeService(initial: VenueOrder[]) {
  let current: VenueOrder[] | Error = initial;
  const list = jest.fn(async () => {
    if (current instanceof Error) throw current;
    return current;
  });
  const service: OrdersService = { list, get: async () => order('x'), retryReceipt: jest.fn(), refund: jest.fn() };
  return { service, list, set: (next: VenueOrder[] | Error) => (current = next) };
}

const INTERVAL = 15_000;

async function setup(initial: VenueOrder[]) {
  const fake = fakeService(initial);
  const wrapper = ({ children }: { children: ReactNode }) => (
    <OrdersProvider service={fake.service} intervalMs={INTERVAL}>
      {children}
    </OrdersProvider>
  );
  const hook = await renderHook(() => useOrders(), { wrapper });
  return { ...fake, ...hook };
}

const flush = () => act(async () => undefined);
const advance = (ms: number) => act(async () => void jest.advanceTimersByTime(ms));

describe('опитування нових замовлень', () => {
  let appStateListener: ((s: AppStateStatus) => void) | null;

  beforeEach(() => {
    jest.useFakeTimers();
    appStateListener = null;
    jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, listener) => {
      appStateListener = listener as (s: AppStateStatus) => void;
      return { remove: () => (appStateListener = null) } as ReturnType<typeof AppState.addEventListener>;
    });
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('перший тік — точка відліку: цифра є, «нових» немає', async () => {
    const { result } = await setup([order('a'), order('b', { today: false })]);
    await flush();
    expect(result.current.loaded).toBe(true);
    expect(result.current.pendingCount).toBe(1);
    expect(result.current.fresh).toBeNull();
  });

  it('через 15 с нове замовлення приходить рівно одне, і цифра росте', async () => {
    const { result, set, list } = await setup([order('a')]);
    await flush();
    set([order('a'), order('b')]);
    await advance(INTERVAL);
    expect(list).toHaveBeenCalledTimes(2);
    expect(result.current.fresh?.orders.map((o) => o.order_id)).toEqual(['b']);
    expect(result.current.pendingCount).toBe(2);
  });

  it('видане замовлення зникає, нового не зʼявляється', async () => {
    const { result, set } = await setup([order('a'), order('b')]);
    await flush();
    set([order('b')]);
    await advance(INTERVAL);
    expect(result.current.pendingCount).toBe(1);
    expect(result.current.fresh).toBeNull();
  });

  it('помилка мережі не змінює стан; наступний тік підхоплює нове', async () => {
    const { result, set } = await setup([order('a')]);
    await flush();
    set(new Error('NETWORK'));
    await advance(INTERVAL);
    expect(result.current.pendingCount).toBe(1);
    set([order('a'), order('c')]);
    await advance(INTERVAL);
    expect(result.current.fresh?.orders.map((o) => o.order_id)).toEqual(['c']);
  });

  it('у фоні не опитує; після повернення — одразу тік', async () => {
    const { list } = await setup([order('a')]);
    await flush();
    expect(list).toHaveBeenCalledTimes(1);
    await act(async () => appStateListener?.('background'));
    await advance(INTERVAL * 3);
    expect(list).toHaveBeenCalledTimes(1);
    await act(async () => appStateListener?.('active'));
    expect(list).toHaveBeenCalledTimes(2);
  });

  it('refresh() оновлює список одразу, не чекаючи тіку', async () => {
    const { result, set } = await setup([order('a'), order('b')]);
    await flush();
    set([order('b')]);
    await act(() => result.current.refresh());
    expect(result.current.pendingCount).toBe(1);
  });

  it('clearFresh() ховає пачку нових', async () => {
    const { result, set } = await setup([order('a')]);
    await flush();
    set([order('a'), order('b')]);
    await advance(INTERVAL);
    await act(async () => result.current.clearFresh());
    expect(result.current.fresh).toBeNull();
  });
});

describe('видане без звʼязку зникає з «Очікують видачі» (PRD 8, FR-8.11)', () => {
  it('замовлення з черги на телефоні не показується як очікуване, хоч копія ще стара', async () => {
    const { createOfflineQueue } = jest.requireActual<typeof import('../../../data/offline/queue')>('../../../data/offline/queue');
    const { createMemoryStorage } = jest.requireActual<typeof import('../../../data/api/storage')>('../../../data/api/storage');
    const queue = createOfflineQueue(createMemoryStorage(), () => ({ login: 'cashier.olena', venueId: 'venue-1' }));
    const fake = fakeService([order('a'), order('b')]);
    const wrapper = ({ children }: { children: ReactNode }) => (
      <OrdersProvider service={fake.service} queue={queue}>
        {children}
      </OrdersProvider>
    );
    const hook = await renderHook(() => useOrders(), { wrapper });
    await act(async () => undefined);
    expect(hook.result.current.pending.map((o) => o.order_id)).toEqual(['a', 'b']);
    await act(async () => {
      await queue.add({ id: 'act-1', order_id: 'a', ref: { confirmation_code: 'K7Q-4M2' }, handed_over_at: '2026-12-15T15:30:00.000Z', allow_late: false, lot_name: 'Лот a', quantity: 1 });
    });
    expect(hook.result.current.pending.map((o) => o.order_id)).toEqual(['b']);
    expect(hook.result.current.pendingCount).toBe(1);
  });
});

describe('після відправки черги список оновлюється одразу (PRD 8)', () => {
  it('дія пішла з черги — новий запит списку, не чекаючи 15 с', async () => {
    const { createOfflineQueue } = jest.requireActual<typeof import('../../../data/offline/queue')>('../../../data/offline/queue');
    const { createMemoryStorage } = jest.requireActual<typeof import('../../../data/api/storage')>('../../../data/api/storage');
    const queue = createOfflineQueue(createMemoryStorage(), () => ({ login: 'cashier.olena', venueId: 'venue-1' }));
    await queue.add({ id: 'act-1', order_id: 'a', ref: { confirmation_code: 'K7Q-4M2' }, handed_over_at: '2026-12-15T15:30:00.000Z', allow_late: false, lot_name: 'Лот a', quantity: 1 });
    const fake = fakeService([order('a'), order('b')]);
    const wrapper = ({ children }: { children: ReactNode }) => (
      <OrdersProvider service={fake.service} queue={queue} intervalMs={60_000}>
        {children}
      </OrdersProvider>
    );
    const hook = await renderHook(() => useOrders(), { wrapper });
    await act(async () => undefined);
    const calls = fake.list.mock.calls.length;
    fake.set([order('b')]);
    await act(async () => queue.remove('act-1'));
    await act(async () => undefined);
    expect(fake.list.mock.calls.length).toBe(calls + 1);
    expect(hook.result.current.pending.map((o) => o.order_id)).toEqual(['b']);
  });
});
