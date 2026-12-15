import { render, screen, userEvent } from '@testing-library/react-native';
import type { ReactElement } from 'react';
import { ThemeProvider } from '../../../theme';
import type { VenueOrder } from '../../../data/orders';
import { PendingOrdersList } from '../PendingOrdersList';

jest.mock('react-native/Libraries/Utilities/useColorScheme', () => ({ __esModule: true, default: () => 'light' }));

const wrap = (ui: ReactElement) => render(<ThemeProvider>{ui}</ThemeProvider>);
const order = (id: string, extra: Partial<VenueOrder> = {}): VenueOrder => ({
  order_id: id, lot_name: `Лот ${id}`, photo: null, quantity: 2, unit_price_minor: 6900, total_minor: 13800, currency: 'UAH',
  pickup_from: '2026-12-15T17:00:00.000Z', pickup_to: '2026-12-15T19:00:00.000Z', purchased_at: '2026-12-15T14:00:00.000Z',
  status: 'awaiting_pickup', redeemed_at: null, today: true, expired: false, ...extra,
});

describe('Очікують видачі', () => {
  it('заголовок із кількістю, рядки з назвою × кількістю й сумою; натискання відкриває деталі', async () => {
    const onOpen = jest.fn();
    const user = userEvent.setup();
    await wrap(<PendingOrdersList orders={[order('a'), order('b')]} loaded onOpen={onOpen} bottomInset={0} />);
    expect(screen.getByRole('header')).toHaveTextContent('Очікують видачі · 2');
    expect(screen.getByText('Лот a × 2')).toBeOnTheScreen();
    expect(screen.getAllByText('138 ₴')).toHaveLength(2);
    await user.press(screen.getByRole('button', { name: /^Лот b × 2/ }));
    expect(onOpen).toHaveBeenCalledWith('b');
  });

  it('прострочене — позначка «Вікно минуло» з іконкою, не лише колір', async () => {
    await wrap(<PendingOrdersList orders={[order('a', { expired: true })]} loaded onOpen={jest.fn()} bottomInset={0} />);
    expect(screen.getByTestId('order-expired')).toHaveTextContent(/^Вікно минуло о /);
    expect(screen.getByTestId('icon-error', { includeHiddenElements: true })).toBeOnTheScreen();
  });

  it('порожньо — пояснення; до першої відповіді — завантаження, а не «порожньо»', async () => {
    const view = await wrap(<PendingOrdersList orders={[]} loaded onOpen={jest.fn()} bottomInset={0} />);
    expect(screen.getByText(/Замовлень на сьогодні поки немає/)).toBeOnTheScreen();
    await view.rerender(<ThemeProvider><PendingOrdersList orders={[]} loaded={false} onOpen={jest.fn()} bottomInset={0} /></ThemeProvider>);
    expect(screen.getByLabelText('Завантажуємо замовлення')).toBeOnTheScreen();
    expect(screen.queryByText(/Замовлень на сьогодні поки немає/)).toBeNull();
  });

  it('ручка панелі розгортає й згортає список', async () => {
    const onToggle = jest.fn();
    const user = userEvent.setup();
    const { rerender } = await wrap(<PendingOrdersList orders={[]} loaded onOpen={jest.fn()} bottomInset={0} expanded={false} onToggle={onToggle} />);
    await user.press(screen.getByRole('button', { name: 'Розгорнути список' }));
    expect(onToggle).toHaveBeenCalledTimes(1);
    await rerender(<ThemeProvider><PendingOrdersList orders={[]} loaded onOpen={jest.fn()} bottomInset={0} expanded onToggle={onToggle} /></ThemeProvider>);
    expect(screen.getByRole('button', { name: 'Згорнути список' })).toBeOnTheScreen();
  });
});
