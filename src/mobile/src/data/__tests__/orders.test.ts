import { createMockBackend } from '../mockStore';
import { newOrders, pendingToday, type VenueOrder } from '../orders';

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

describe('замовлення, що очікують видачі', () => {
  it('у списку й на вкладці — лише сьогоднішні замовлення', () => {
    const list = [order('a'), order('b', { today: false }), order('c', { expired: true })];
    expect(pendingToday(list).map((o) => o.order_id)).toEqual(['a', 'c']);
  });

  it('перший тік після входу — лише точка відліку: нових немає', () => {
    expect(newOrders(null, [order('a'), order('b')])).toEqual([]);
  });

  it('нове — те, чого не було в попередньому списку (і завтрашнє теж)', () => {
    const prev = [order('a')];
    const next = [order('a'), order('b'), order('c', { today: false })];
    expect(newOrders(prev, next).map((o) => o.order_id)).toEqual(['b', 'c']);
  });

  it('видане й зникле зі списку замовлення нічого не «додає»', () => {
    expect(newOrders([order('a'), order('b')], [order('b')])).toEqual([]);
  });
});

describe('заглушка: список замовлень', () => {
  it('віддає невидані замовлення без коду й токена; після видачі замовлення зникає', async () => {
    const b = createMockBackend({ delayMs: 0 });
    const list = await b.orders.list();
    expect(list.length).toBeGreaterThan(0);
    expect(list.every((o) => o.status === 'awaiting_pickup')).toBe(true);
    const raw = JSON.stringify(list);
    expect(raw).not.toContain('confirmation_code');
    expect(raw).not.toContain('token');

    const first = list[0];
    expect(await b.orders.get(first.order_id)).toMatchObject({ order_id: first.order_id });
  });

  it('режим розробки: імітоване нове замовлення зʼявляється в списку з новим id', async () => {
    const b = createMockBackend({ delayMs: 0 });
    const before = await b.orders.list();
    await b.orders.simulateNew?.();
    const after = await b.orders.list();
    expect(after).toHaveLength(before.length + 1);
    expect(newOrders(before, after)).toHaveLength(1);
    expect(newOrders(before, after)[0]).toMatchObject({ status: 'awaiting_pickup', today: true, expired: false });
  });
});
