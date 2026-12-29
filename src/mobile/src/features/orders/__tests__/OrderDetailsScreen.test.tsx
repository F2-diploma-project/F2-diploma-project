import { render, screen, userEvent } from '@testing-library/react-native';
import { Linking } from 'react-native';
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
    await user.press(screen.getByRole('button', { name: 'Ввести код вручну' }));
    expect(onScan).toHaveBeenCalled();
    expect(onManual).toHaveBeenCalled();
  });

  it('видане замовлення — статус «Видано», без дій видачі', async () => {
    const picked: VenueOrder = { ...(await createMockBackend({ delayMs: 0 }).orders.list())[0], status: 'picked_up', redeemed_at: new Date().toISOString() };
    const service: OrdersService = { list: async () => [], get: async () => picked, retryReceipt: jest.fn(), refund: jest.fn() };
    await wrap(<OrderDetailsScreen service={service} orderId={picked.order_id} onClose={noop} onScan={noop} onManual={noop} />);
    expect(await screen.findByLabelText('Статус: Видано')).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Сканувати QR-код' })).toBeNull();
  });

  it('чуже чи неіснуюче замовлення — «Замовлення не знайдено»', async () => {
    const service: OrdersService = { list: async () => [], get: async () => { throw new OrdersError('NOT_FOUND'); }, retryReceipt: jest.fn(), refund: jest.fn() };
    await wrap(<OrderDetailsScreen service={service} orderId="x" onClose={noop} onScan={noop} onManual={noop} />);
    expect(await screen.findByText('Замовлення не знайдено')).toBeOnTheScreen();
  });
});

describe('Фіскальний чек у деталях замовлення (лише адміністратор)', () => {
  const issued = { status: 'issued' as const, fiscal_number: 'TEST-0001', receipt_url: 'https://check.example/receipt.png', issued_at: '2026-12-29T10:00:00.000Z', error_code: null };
  const base = async (): Promise<VenueOrder> => (await createMockBackend({ delayMs: 0 }).orders.list())[0];
  const fakeService = (order: VenueOrder, over: Partial<OrdersService> = {}): OrdersService => ({
    list: () => Promise.resolve([order]),
    get: () => Promise.resolve(order),
    retryReceipt: jest.fn().mockResolvedValue({ ...issued, status: 'pending', fiscal_number: null, receipt_url: null, issued_at: null, refund: null }),
    refund: jest.fn(),
    ...over,
  });
  const show = (service: OrdersService, order: VenueOrder) =>
    wrap(<OrderDetailsScreen service={service} orderId={order.order_id} onClose={noop} onScan={noop} onManual={noop} />);

  it('виданий чек: мітка, фіскальний номер і «Відкрити чек»', async () => {
    const order = { ...(await base()), fiscal_receipt: { ...issued, refund: null } };
    const openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
    const user = userEvent.setup();
    await show(fakeService(order), order);

    expect(await screen.findByText('Чек видано')).toBeOnTheScreen();
    expect(screen.getByText('Фіскальний номер')).toBeOnTheScreen();
    expect(screen.getByText('TEST-0001')).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Відкрити чек' }));
    expect(openURL).toHaveBeenCalledWith('https://check.example/receipt.png');
  });

  it('збій відкриття посилання не ламає екран', async () => {
    const order = { ...(await base()), fiscal_receipt: { ...issued, refund: null } };
    jest.spyOn(Linking, 'openURL').mockRejectedValue(new Error('no browser'));
    const user = userEvent.setup();
    await show(fakeService(order), order);
    await user.press(await screen.findByRole('button', { name: 'Відкрити чек' }));
    expect(screen.getByText('Чек видано')).toBeOnTheScreen();
  });

  it('чек формується — без посилання', async () => {
    const order = { ...(await base()), fiscal_receipt: { status: 'pending' as const, fiscal_number: null, receipt_url: null, issued_at: null, error_code: null, refund: null } };
    await show(fakeService(order), order);
    expect(await screen.findByText('Чек формується')).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Відкрити чек' })).toBeNull();
  });

  it('чек не видано: «Спробувати ще раз» — один запит навіть при подвійному натисканні, потім «Чек формується»', async () => {
    const order = { ...(await base()), fiscal_receipt: { status: 'failed' as const, fiscal_number: null, receipt_url: null, issued_at: null, error_code: 'provider_unavailable', refund: null } };
    const service = fakeService(order);
    const user = userEvent.setup();
    await show(service, order);

    expect(await screen.findByText('Чек не видано')).toBeOnTheScreen();
    const retry = screen.getByRole('button', { name: 'Спробувати ще раз' });
    await Promise.all([user.press(retry), user.press(retry)]);
    expect(service.retryReceipt).toHaveBeenCalledTimes(1);
    expect(await screen.findByText('Чек формується')).toBeOnTheScreen();
  });

  it('чек повернення — окрема мітка', async () => {
    const order = { ...(await base()), status: 'refunded' as const, refunded_at: '2026-12-29T11:00:00.000Z', fiscal_receipt: { ...issued, refund: { ...issued, fiscal_number: 'TEST-0002' } } };
    await show(fakeService(order), order);
    expect(await screen.findByText('Чек повернення видано')).toBeOnTheScreen();
    expect(screen.getByLabelText('Статус: Повернено')).toBeOnTheScreen();
  });

  it('касир блоку чека не бачить (ключа fiscal_receipt немає)', async () => {
    const order = await base();
    await show(fakeService(order), order);
    await screen.findByText(order.lot_name);
    expect(screen.queryByText(/^Чек /)).toBeNull();
  });
});

describe('«Оформити повернення» (лише адміністратор)', () => {
  const order = async (): Promise<VenueOrder> => ({ ...(await createMockBackend({ delayMs: 0 }).orders.list())[0], fiscal_receipt: null });
  const make = (o: VenueOrder) => ({
    list: () => Promise.resolve([o]),
    get: jest.fn().mockResolvedValue(o),
    retryReceipt: jest.fn(),
    refund: jest.fn().mockResolvedValue({ ...o, status: 'refunded', refunded_at: '2026-12-29T11:00:00.000Z' }),
  });

  it('діалог з текстами; «Скасувати» — 0 запитів; «Оформити» — рівно 1, тост і «Повернено»', async () => {
    const o = await order();
    const service = make(o);
    const user = userEvent.setup();
    await wrap(<OrderDetailsScreen service={service} orderId={o.order_id} isAdmin onClose={noop} onScan={noop} onManual={noop} />);

    await user.press(await screen.findByRole('button', { name: 'Оформити повернення' }));
    expect(screen.getByText('Оформити повернення?')).toBeOnTheScreen();
    expect(screen.getByText('Замовлення стане недійсним, система видасть чек повернення. Гроші покупцю повертає застосунок покупця.')).toBeOnTheScreen();
    await user.press(screen.getByText('Скасувати'));
    expect(service.refund).not.toHaveBeenCalled();

    await user.press(screen.getByRole('button', { name: 'Оформити повернення' }));
    await user.press(screen.getByText('Оформити'));
    expect(service.refund).toHaveBeenCalledTimes(1);
    expect(await screen.findByText('Повернення оформлено.')).toBeOnTheScreen();
    expect(screen.getByLabelText('Статус: Повернено')).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Оформити повернення' })).toBeNull();
  });

  it('касир кнопки не бачить; повернене замовлення — теж без кнопки', async () => {
    const o = await order();
    await wrap(<OrderDetailsScreen service={make(o)} orderId={o.order_id} onClose={noop} onScan={noop} onManual={noop} />);
    await screen.findByText(o.lot_name);
    expect(screen.queryByRole('button', { name: 'Оформити повернення' })).toBeNull();
  });

  it('повернене замовлення в адміністратора — без кнопки й без дій видачі', async () => {
    const o = { ...(await order()), status: 'refunded' as const, refunded_at: '2026-12-29T11:00:00.000Z' };
    await wrap(<OrderDetailsScreen service={make(o)} orderId={o.order_id} isAdmin onClose={noop} onScan={noop} onManual={noop} />);
    expect(await screen.findByLabelText('Статус: Повернено')).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Оформити повернення' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Сканувати QR-код' })).toBeNull();
  });
});
