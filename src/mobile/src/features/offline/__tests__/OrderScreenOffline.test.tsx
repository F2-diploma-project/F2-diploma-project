import { act, render, screen } from '@testing-library/react-native';
import type { ReactElement } from 'react';
import { ThemeProvider } from '../../../theme';
import { connection } from '../../../data/offline/connection';
import { PickupError, type OrderPreview, type PickupService } from '../../../data/pickup';
import { OrderScreen } from '../../pickup/OrderScreen';

jest.mock('react-native/Libraries/Utilities/useColorScheme', () => ({ __esModule: true, default: () => 'light' }));

const wrap = (ui: ReactElement) => render(<ThemeProvider>{ui}</ThemeProvider>);
const handlers = () => ({ onIssued: jest.fn(), onClose: jest.fn(), onScan: jest.fn(), onManual: jest.fn() });
const soon = new Date(Date.now() + 3_600_000).toISOString();
const preview = (extra: Partial<OrderPreview> = {}): OrderPreview => ({
  order_id: 'o-1',
  confirmation_code: 'K7Q-4M2',
  lot_name: 'Сет «Круасан + кава»',
  photo: null,
  is_surprise: false,
  surprise_hint: null,
  quantity: 2,
  unit_price_minor: 6900,
  total_minor: 13800,
  currency: 'UAH',
  pickup_from: new Date().toISOString(),
  pickup_to: soon,
  status: 'awaiting_pickup',
  redeemed_at: null,
  ...extra,
});
const serviceWith = (lookup: PickupService['lookup']): PickupService => ({ lookup, redeem: jest.fn() });

describe('Замовлення без звʼязку (PRD 8, FR-8.7–8.9)', () => {
  afterEach(async () => {
    await act(async () => connection.report('online'));
  });

  it('знайдено за копією — мітка «Перевірено без звʼязку»', async () => {
    await wrap(<OrderScreen service={serviceWith(async () => preview({ offline: true }))} pickupRef={{ confirmation_code: 'K7Q-4M2' }} {...handlers()} />);
    expect(await screen.findByText('Перевірено без звʼязку')).toBeOnTheScreen();
  });

  it('онлайн-замовлення — без мітки', async () => {
    await wrap(<OrderScreen service={serviceWith(async () => preview())} pickupRef={{ confirmation_code: 'K7Q-4M2' }} {...handlers()} />);
    expect(await screen.findByText('Код K7Q-4M2')).toBeOnTheScreen();
    expect(screen.queryByText('Перевірено без звʼязку')).toBeNull();
  });

  it('QR без звʼязку: код невідомий — заголовок без коду', async () => {
    await wrap(<OrderScreen service={serviceWith(async () => preview({ offline: true, confirmation_code: '' }))} pickupRef={{ token: 'x' }} {...handlers()} />);
    expect(await screen.findByText('Замовлення за QR-кодом')).toBeOnTheScreen();
  });

  it('немає сьогоднішньої копії — «Немає замовлень на сьогодні»', async () => {
    await wrap(<OrderScreen service={serviceWith(() => Promise.reject(new PickupError('OFFLINE_NO_DATA')))} pickupRef={{ confirmation_code: 'K7Q-4M2' }} {...handlers()} />);
    expect(await screen.findByText('Немає замовлень на сьогодні')).toBeOnTheScreen();
    expect(screen.getByText('Підключіться до інтернету, щоб завантажити замовлення.')).toBeOnTheScreen();
  });

  it('код підійшов до кількох замовлень — видачі немає', async () => {
    await wrap(<OrderScreen service={serviceWith(() => Promise.reject(new PickupError('OFFLINE_AMBIGUOUS')))} pickupRef={{ confirmation_code: 'K7Q-4M2' }} {...handlers()} />);
    expect(await screen.findByText('Не вдалося перевірити код')).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Видати замовлення' })).toBeNull();
  });

  it('не знайдено без звʼязку — пояснення, що шукали серед збережених замовлень', async () => {
    connection.report('offline');
    await wrap(<OrderScreen service={serviceWith(() => Promise.reject(new PickupError('TOKEN_NOT_FOUND')))} pickupRef={{ confirmation_code: 'ZZZ-999' }} {...handlers()} />);
    expect(await screen.findByText('Код не знайдено')).toBeOnTheScreen();
    expect(screen.getByText('Серед збережених замовлень на сьогодні такого коду немає. Перевірте код або дочекайтеся звʼязку.')).toBeOnTheScreen();
  });

  it('ліміт без звʼязку — той самий текст, що й онлайн (FR-8.25)', async () => {
    await wrap(<OrderScreen service={serviceWith(() => Promise.reject(new PickupError('RATE_LIMITED')))} pickupRef={{ confirmation_code: 'ZZZ-999' }} {...handlers()} />);
    expect(await screen.findByText('Забагато спроб')).toBeOnTheScreen();
  });
});
