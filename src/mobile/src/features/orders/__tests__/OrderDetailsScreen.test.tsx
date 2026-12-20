import { render, screen, userEvent } from '@testing-library/react-native';
import type { ReactElement } from 'react';
import { ThemeProvider } from '../../../theme';
import { createMockBackend, FIXTURE_ORDERS } from '../../../data/mockStore';
import { OrdersError, type OrdersService, type VenueOrder } from '../../../data/orders';
import { OrderDetailsScreen } from '../OrderDetailsScreen';

jest.mock('react-native/Libraries/Utilities/useColorScheme', () => ({ __esModule: true, default: () => 'light' }));

const wrap = (ui: ReactElement) => render(<ThemeProvider>{ui}</ThemeProvider>);
const noop = () => undefined;

describe('Деталі замовлення', () => {
  it('показує що, скільки, суму, вікно й статус «Очікує видачі» — без коду', async () => {
    const service = createMockBackend({ delayMs: 0 }).orders;
    const order = (await service.list()).find((o) => o.lot_name === FIXTURE_ORDERS.awaiting.lot_name) as VenueOrder;
    await wrap(<OrderDetailsScreen service={service} orderId={order.order_id} onClose={noop} onScan={noop} onManual={noop} />);
    expect(await screen.findByText(FIXTURE_ORDERS.awaiting.lot_name)).toBeOnTheScreen();
    expect(screen.getByText('× 2')).toBeOnTheScreen();
    expect(screen.getByLabelText('Статус: Очікує видачі')).toHaveTextContent('Очікує видачі');
    expect(screen.getByText(/^Забрати сьогодні з /)).toBeOnTheScreen();
    expect(screen.queryByText(new RegExp(FIXTURE_ORDERS.awaiting.code))).toBeNull();
    expect(screen.queryByText(/Код/)).toBeNull();
  });

  it('кнопки ведуть до сканера і до введення коду', async () => {
    const service = createMockBackend({ delayMs: 0 }).orders;
    const [order] = await service.list();
    const onScan = jest.fn();
    const onManual = jest.fn();
    const user = userEvent.setup();
    await wrap(<OrderDetailsScreen service={service} orderId={order.order_id} onClose={noop} onScan={onScan} onManual={onManual} />);
    await user.press(await screen.findByRole('button', { name: 'Сканувати QR-код' }));
    await user.press(screen.getByRole('button', { name: 'Ввести код' }));
    expect(onScan).toHaveBeenCalled();
    expect(onManual).toHaveBeenCalled();
  });

  it('видане замовлення — статус «Видано», без дій видачі', async () => {
    const picked: VenueOrder = { ...(await createMockBackend({ delayMs: 0 }).orders.list())[0], status: 'picked_up', redeemed_at: new Date().toISOString() };
    const service: OrdersService = { list: async () => [], get: async () => picked };
    await wrap(<OrderDetailsScreen service={service} orderId={picked.order_id} onClose={noop} onScan={noop} onManual={noop} />);
    expect(await screen.findByLabelText('Статус: Видано')).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Сканувати QR-код' })).toBeNull();
  });

  it('чуже чи неіснуюче замовлення — «Замовлення не знайдено»', async () => {
    const service: OrdersService = { list: async () => [], get: async () => { throw new OrdersError('NOT_FOUND'); } };
    await wrap(<OrderDetailsScreen service={service} orderId="x" onClose={noop} onScan={noop} onManual={noop} />);
    expect(await screen.findByText('Замовлення не знайдено')).toBeOnTheScreen();
  });
});
