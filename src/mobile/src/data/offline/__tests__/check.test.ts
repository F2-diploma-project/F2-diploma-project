import AsyncStorage from '@react-native-async-storage/async-storage';
import { readFileSync } from 'fs';
import { join } from 'path';
import { PickupError, type PickupRef } from '../../pickup';
import type { VenueOrder } from '../../orders';
import { createOfflineLookup, fingerprintOf, isVenueToday, OFFLINE_MISSES_LIMIT, withOfflineLookup } from '../check';
import { createConnectionStore } from '../connection';
import { createSnapshotStore } from '../snapshot';

/** Той самий контрольний вектор, що й у тестах сервера (NFR-8.1), пораховано незалежно. */
const vector = JSON.parse(readFileSync(join(__dirname, '..', '..', '..', '..', '..', 'backend', 'test', 'fixtures', 'offline-check-vector.json'), 'utf8')) as {
  order_id: string;
  confirmation_code: string;
  qr_token: string;
  expected: { code: string; qr: string };
};

const order = (id: string, check: VenueOrder['offline_check'], extra: Partial<VenueOrder> = {}): VenueOrder => ({
  order_id: id,
  lot_name: `Лот ${id}`,
  photo: null,
  quantity: 2,
  unit_price_minor: 6900,
  total_minor: 13800,
  currency: 'UAH',
  pickup_from: '2026-12-29T15:00:00.000Z',
  pickup_to: '2026-12-29T19:00:00.000Z',
  purchased_at: '2026-12-29T12:00:00.000Z',
  status: 'awaiting_pickup',
  redeemed_at: null,
  refunded_at: null,
  today: true,
  expired: false,
  offline_check: check,
  ...extra,
});

describe('відбиток коду (NFR-8.1)', () => {
  it('збігається з незалежно порахованим вектором — для коду й для QR', async () => {
    await expect(fingerprintOf(vector.order_id, { confirmation_code: vector.confirmation_code })).resolves.toBe(vector.expected.code);
    await expect(fingerprintOf(vector.order_id, { token: vector.qr_token })).resolves.toBe(vector.expected.qr);
  });
});

describe('«сьогодні» — за днем закладу (FR-8.23)', () => {
  it('порівнює дати в часовому поясі закладу, а не телефона', () => {
    // 23:30 UTC 28 грудня — це вже 29 грудня в Києві.
    expect(isVenueToday('2026-12-28T23:30:00.000Z', new Date('2026-12-29T10:00:00.000Z'), 'Europe/Kyiv')).toBe(true);
    expect(isVenueToday('2026-12-28T20:00:00.000Z', new Date('2026-12-29T10:00:00.000Z'), 'Europe/Kyiv')).toBe(false);
  });
});

describe('перевірка коду без звʼязку (FR-8.7–8.9, FR-8.23)', () => {
  let now: Date;

  async function setup(orders: VenueOrder[], savedAt = '2026-12-29T13:00:00.000Z') {
    now = new Date('2026-12-29T14:00:00.000Z');
    await AsyncStorage.clear();
    const snapshots = createSnapshotStore(AsyncStorage, () => new Date(savedAt));
    snapshots.setScope({ login: 'cashier.olena', venueId: 'venue-1', timezone: 'Europe/Kyiv' });
    await snapshots.save('orders.list', orders);
    return createOfflineLookup({ snapshots, storage: AsyncStorage, now: () => now });
  }

  it('правильний код відкриває замовлення з копії з позначкою «без звʼязку»', async () => {
    const lookup = await setup([order(vector.order_id, vector.expected), order('other', { code: '00000', qr: '00000' })]);
    const preview = await lookup({ confirmation_code: vector.confirmation_code });
    expect(preview).toMatchObject({ order_id: vector.order_id, confirmation_code: vector.confirmation_code, status: 'awaiting_pickup', offline: true });
  });

  it('QR: замовлення знайдено, код невідомий', async () => {
    const lookup = await setup([order(vector.order_id, vector.expected)]);
    await expect(lookup({ token: vector.qr_token })).resolves.toMatchObject({ order_id: vector.order_id, confirmation_code: '', offline: true });
  });

  it('незнайомий код — «не знайдено»; замовлення без відбитка не розглядаються', async () => {
    const lookup = await setup([order(vector.order_id, null)]);
    await expect(lookup({ confirmation_code: vector.confirmation_code })).rejects.toEqual(new PickupError('TOKEN_NOT_FOUND'));
  });

  it('відбиток збігся з кількома замовленнями — офлайн-видачі немає', async () => {
    const lookup = await setup([order(vector.order_id, vector.expected), order(vector.order_id, vector.expected, { lot_name: 'Двійник' })]);
    await expect(lookup({ confirmation_code: vector.confirmation_code })).rejects.toEqual(new PickupError('OFFLINE_AMBIGUOUS'));
  });

  it('копія не сьогоднішня або її немає — «немає замовлень на сьогодні»', async () => {
    const yesterday = await setup([order(vector.order_id, vector.expected)], '2026-12-28T12:00:00.000Z');
    await expect(yesterday({ confirmation_code: vector.confirmation_code })).rejects.toEqual(new PickupError('OFFLINE_NO_DATA'));
    const none = await setup([]);
    await AsyncStorage.clear();
    await expect(none({ confirmation_code: vector.confirmation_code })).rejects.toEqual(new PickupError('OFFLINE_NO_DATA'));
  });

  it('після 10 невдалих кодів за хвилину — ліміт, навіть після перезапуску; за хвилину знову можна', async () => {
    let lookup = await setup([order(vector.order_id, vector.expected)]);
    for (let i = 0; i < OFFLINE_MISSES_LIMIT; i += 1) {
      await expect(lookup({ confirmation_code: 'ZZZ-999' })).rejects.toEqual(new PickupError('TOKEN_NOT_FOUND'));
    }
    // «Перезапуск»: новий обʼєкт перевірки над тим самим сховищем.
    const snapshots = createSnapshotStore(AsyncStorage);
    snapshots.setScope({ login: 'cashier.olena', venueId: 'venue-1', timezone: 'Europe/Kyiv' });
    lookup = createOfflineLookup({ snapshots, storage: AsyncStorage, now: () => now });
    await expect(lookup({ confirmation_code: vector.confirmation_code })).rejects.toEqual(new PickupError('RATE_LIMITED'));
    now = new Date(now.getTime() + 61_000);
    await expect(lookup({ confirmation_code: vector.confirmation_code })).resolves.toMatchObject({ order_id: vector.order_id });
  });

  it('незнайомі QR без звʼязку теж рахуються в ліміт: 10 промахів — і скан, і код чекають хвилину', async () => {
    const lookup = await setup([order(vector.order_id, vector.expected)]);
    for (let i = 0; i < OFFLINE_MISSES_LIMIT; i += 1) {
      await expect(lookup({ token: `forged-token-${i}` })).rejects.toEqual(new PickupError('TOKEN_NOT_FOUND'));
    }
    await expect(lookup({ token: vector.qr_token })).rejects.toEqual(new PickupError('RATE_LIMITED'));
    await expect(lookup({ confirmation_code: vector.confirmation_code })).rejects.toEqual(new PickupError('RATE_LIMITED'));
  });
});

describe('сервіс видачі без звʼязку (FR-8.7)', () => {
  it('онлайн — відповідь сервера; мережева помилка без звʼязку — перевірка за копією; інші помилки — як є', async () => {
    const connection = createConnectionStore();
    const online = { order_id: 'srv' } as never;
    let fail: PickupError | null = null;
    const service = {
      lookup: jest.fn(async (_ref: PickupRef) => {
        if (fail === null) return online;
        if (fail.code === 'NETWORK') connection.report('offline');
        throw fail;
      }),
      redeem: jest.fn(),
    };
    const offline = jest.fn(async (_ref: PickupRef) => ({ order_id: 'copy', offline: true }) as never);
    const wrapped = withOfflineLookup(service, offline, connection);
    await expect(wrapped.lookup({ confirmation_code: 'ABC-123' })).resolves.toBe(online);
    fail = new PickupError('TOKEN_NOT_FOUND');
    await expect(wrapped.lookup({ confirmation_code: 'ABC-123' })).rejects.toEqual(fail);
    fail = new PickupError('NETWORK');
    await expect(wrapped.lookup({ confirmation_code: 'ABC-123' })).resolves.toMatchObject({ order_id: 'copy' });
    expect(offline).toHaveBeenCalledWith({ confirmation_code: 'ABC-123' });
  });
});

describe('заглушка віддає ті самі відбитки, що й сервер (FR-8.6)', () => {
  it('для замовлення, що чекає видачі, — відбиток коду й QR; перевірка за ними знаходить замовлення', async () => {
    const { createMockBackend, FIXTURE_ORDERS } = jest.requireActual<typeof import('../../mockStore')>('../../mockStore');
    const [first] = await createMockBackend({ delayMs: 0 }).orders.list();
    expect(first.offline_check).toEqual({
      code: await fingerprintOf(first.order_id, { confirmation_code: FIXTURE_ORDERS.awaiting.code }),
      qr: await fingerprintOf(first.order_id, { token: FIXTURE_ORDERS.awaiting.token }),
    });
  });
});
