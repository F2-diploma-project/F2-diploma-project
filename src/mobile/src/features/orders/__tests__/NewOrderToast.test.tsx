import { act, render, screen, userEvent } from '@testing-library/react-native';
import type { ComponentProps } from 'react';
import { ThemeProvider } from '../../../theme';
import type { VenueOrder } from '../../../data/orders';
import { DEFAULT_NOTIFICATIONS } from '../../../data/settings';
import { inPickupFlow, NewOrderToast, TOAST_MS, toastText } from '../NewOrderToast';

jest.mock('react-native/Libraries/Utilities/useColorScheme', () => ({ __esModule: true, default: () => 'light' }));

const order = (id: string, lot_name: string, quantity = 1): VenueOrder => ({
  order_id: id,
  lot_name,
  photo: null,
  quantity,
  unit_price_minor: 6000,
  total_minor: 6000 * quantity,
  currency: 'UAH',
  pickup_from: '2026-12-15T17:00:00.000Z',
  pickup_to: '2026-12-15T19:00:00.000Z',
  purchased_at: '2026-12-15T15:00:00.000Z',
  status: 'awaiting_pickup',
  redeemed_at: null,
  refunded_at: null,
  today: true,
  expired: false, offline_check: null,
});

const one = { seq: 1, orders: [order('o1', 'Кіш зі шпинатом')] };

async function setup(props: Partial<ComponentProps<typeof NewOrderToast>> = {}) {
  const onOpen = jest.fn();
  const onDone = jest.fn();
  const play = jest.fn();
  const loadPrefs = jest.fn(async () => DEFAULT_NOTIFICATIONS);
  await render(
    <ThemeProvider>
      <NewOrderToast fresh={one} pathname="/lots" bottom={100} onOpen={onOpen} onDone={onDone} play={play} loadPrefs={loadPrefs} {...props} />
    </ThemeProvider>,
  );
  await act(async () => undefined);
  return { onOpen, onDone, play, loadPrefs };
}

describe('Картка «Нове замовлення»', () => {
  afterEach(() => jest.useRealTimers());

  it('текст для одного й кількох замовлень', () => {
    expect(toastText([order('a', 'Кіш зі шпинатом')])).toBe('Нове замовлення · Кіш зі шпинатом × 1');
    expect(toastText([order('a', 'Кіш'), order('b', 'Круасан', 2)])).toBe('Нових замовлень: 2');
  });

  it('потік видачі — /pickup, /redeem/*, /orders/*', () => {
    expect(inPickupFlow('/pickup')).toBe(true);
    expect(inPickupFlow('/redeem/code')).toBe(true);
    expect(inPickupFlow('/orders/123')).toBe(true);
    expect(inPickupFlow('/lots')).toBe(false);
    expect(inPickupFlow('/pickups-report')).toBe(false);
  });

  it('показує картку зі звуком; «Відкрити» веде до деталей замовлення', async () => {
    const { onOpen, onDone, play } = await setup();
    expect(screen.getByText('Нове замовлення · Кіш зі шпинатом × 1')).toBeOnTheScreen();
    expect(play).toHaveBeenCalledTimes(1);
    await userEvent.setup().press(screen.getByRole('button', { name: 'Відкрити' }));
    expect(onOpen).toHaveBeenCalledWith('o1');
    expect(onDone).toHaveBeenCalled();
    expect(screen.queryByTestId('new-order-toast')).toBeNull();
  });

  it('кілька замовлень — «Відкрити» веде на «Видачу»', async () => {
    const { onOpen } = await setup({ fresh: { seq: 2, orders: [order('a', 'Кіш'), order('b', 'Круасан')] } });
    await userEvent.setup().press(screen.getByRole('button', { name: 'Відкрити' }));
    expect(onOpen).toHaveBeenCalledWith(null);
  });

  it('зникає сама через 5 с', async () => {
    jest.useFakeTimers();
    const { onDone } = await setup();
    expect(screen.getByTestId('new-order-toast')).toBeOnTheScreen();
    await act(async () => {
      jest.advanceTimersByTime(TOAST_MS);
    });
    expect(screen.queryByTestId('new-order-toast')).toBeNull();
    expect(onDone).toHaveBeenCalled();
  });

  it('у потоці видачі — ні картки, ні звуку', async () => {
    const { play, onDone } = await setup({ pathname: '/pickup' });
    expect(screen.queryByTestId('new-order-toast')).toBeNull();
    expect(play).not.toHaveBeenCalled();
    expect(onDone).toHaveBeenCalled();
  });

  it('перемикач «Нові замовлення» вимкнено — ні картки, ні звуку', async () => {
    const { play, onDone } = await setup({ loadPrefs: async () => ({ ...DEFAULT_NOTIFICATIONS, orders: false }) });
    expect(screen.queryByTestId('new-order-toast')).toBeNull();
    expect(play).not.toHaveBeenCalled();
    expect(onDone).toHaveBeenCalled();
  });
});
