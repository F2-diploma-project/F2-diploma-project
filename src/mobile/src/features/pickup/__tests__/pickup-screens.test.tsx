import { render, screen, userEvent, waitFor, within } from '@testing-library/react-native';
import type { ReactElement } from 'react';
import { ThemeProvider } from '../../../theme';
import { colors } from '../../../theme/tokens';
import { withAlpha } from '../../../theme/paperTheme';
import { createMockBackend, FIXTURE_ORDERS } from '../../../data/mockStore';
import { CodeEntryScreen } from '../CodeEntryScreen';
import { IssuedScreen } from '../IssuedScreen';
import { OrderScreen } from '../OrderScreen';
import { PickupError } from '../../../data/pickup';
import { ScannerScreen } from '../ScannerScreen';

jest.mock('react-native/Libraries/Utilities/useColorScheme', () => ({ __esModule: true, default: () => 'light' }));

const mockPermission = { granted: true, canAskAgain: true };
let mockScan: ((e: { data: string; type: string }) => void) | undefined;
jest.mock('expo-camera', () => ({
  useCameraPermissions: () => [mockPermission, jest.fn()],
  CameraView: (props: { onBarcodeScanned?: (e: { data: string; type: string }) => void }) => {
    mockScan = props.onBarcodeScanned;
    const { View } = jest.requireActual('react-native');
    return <View testID="camera" />;
  },
}));

const wrap = (ui: ReactElement) => render(<ThemeProvider>{ui}</ThemeProvider>);
const service = () => createMockBackend({ delayMs: 0 }).pickup;

describe('Сканер видачі', () => {
  beforeEach(() => { mockPermission.granted = true; mockScan = undefined; });

  it('ліхтарик — кругла тональна кнопка, а не гола іконка (design.md, «Дії в шапці»)', async () => {
    await wrap(<ScannerScreen active onScanned={jest.fn()} onManual={jest.fn()} />);
    expect(screen.getByRole('button', { name: 'Увімкнути ліхтарик' })).toHaveStyle({ backgroundColor: withAlpha(colors.light.cameraOnBg, 0.12), borderRadius: 1000, width: 48, height: 48 });
  });

  it('показує видошукач, мітку й «Ввести код вручну»', async () => {
    const onManual = jest.fn();
    const user = userEvent.setup();
    await wrap(<ScannerScreen active onScanned={jest.fn()} onManual={onManual} />);
    expect(screen.getByRole('header', { name: 'Видача' })).toBeOnTheScreen();
    expect(screen.getByText('Видача замовлень')).toBeOnTheScreen();
    expect(screen.getByTestId('camera')).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Ввести код вручну' }));
    expect(onManual).toHaveBeenCalled();
  });

  it('QR замовлення передається один раз, навіть якщо камера бачить його кілька разів', async () => {
    const onScanned = jest.fn();
    await wrap(<ScannerScreen active onScanned={onScanned} onManual={jest.fn()} />);
    mockScan?.({ data: FIXTURE_ORDERS.awaiting.token, type: 'qr' });
    mockScan?.({ data: FIXTURE_ORDERS.awaiting.token, type: 'qr' });
    expect(onScanned).toHaveBeenCalledTimes(1);
    expect(onScanned).toHaveBeenCalledWith({ token: FIXTURE_ORDERS.awaiting.token });
  });

  it('чужий QR — підказка, а не перехід', async () => {
    const onScanned = jest.fn();
    await wrap(<ScannerScreen active onScanned={onScanned} onManual={jest.fn()} />);
    mockScan?.({ data: 'https://example.com', type: 'qr' });
    expect(onScanned).not.toHaveBeenCalled();
    expect(await screen.findByText('Це не QR-код замовлення. Попросіть покупця відкрити замовлення в застосунку.')).toBeOnTheScreen();
  });

  it('неактивний екран (інша вкладка) не вмикає камеру', async () => {
    await wrap(<ScannerScreen active={false} onScanned={jest.fn()} onManual={jest.fn()} />);
    expect(screen.queryByTestId('camera')).toBeNull();
  });

  it('кнопка «Очікують видачі · N» на камері відкриває список', async () => {
    const onOpen = jest.fn();
    await wrap(<ScannerScreen active onScanned={jest.fn()} onManual={jest.fn()} pending={{ count: 3, onOpen }} />);
    expect(screen.getByRole('button', { name: 'Очікують видачі: 3' })).toHaveStyle({ paddingLeft: 22, paddingRight: 16, gap: 6 });
    await userEvent.setup().press(screen.getByRole('button', { name: 'Очікують видачі: 3' }));
    expect(onOpen).toHaveBeenCalled();
  });

  it('без доступу до камери — пояснення й «Ввести код вручну»', async () => {
    mockPermission.granted = false;
    const onManual = jest.fn();
    const user = userEvent.setup();
    await wrap(<ScannerScreen active onScanned={jest.fn()} onManual={onManual} />);
    expect(screen.getByText('Немає доступу до камери')).toBeOnTheScreen();
    expect(screen.queryByTestId('camera')).toBeNull();
    await user.press(screen.getByRole('button', { name: 'Ввести код вручну' }));
    expect(onManual).toHaveBeenCalled();
  });
});

describe('Видача без камери', () => {
  afterEach(() => {
    mockPermission.granted = true;
  });

  it('без доступу до камери список «Очікують видачі» теж відкривається', async () => {
    mockPermission.granted = false;
    const onOpen = jest.fn();
    await wrap(<ScannerScreen active onScanned={jest.fn()} onManual={jest.fn()} pending={{ count: 2, onOpen }} />);
    await userEvent.setup().press(screen.getByRole('button', { name: 'Очікують видачі: 2' }));
    expect(onOpen).toHaveBeenCalled();
  });
});

describe('Код вручну', () => {
  it('приводить код до вигляду K7Q-4M2 і сам шукає після 6 символів', async () => {
    const onSubmit = jest.fn();
    const user = userEvent.setup();
    await wrap(<CodeEntryScreen onSubmit={onSubmit} onBack={jest.fn()} />);
    const input = screen.getByLabelText('Код замовлення');
    await user.type(input, 'k7q4m');
    expect(screen.getByText('Ще 1 символ — і замовлення знайдеться саме')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Знайти замовлення' })).toBeDisabled();
    expect(onSubmit).not.toHaveBeenCalled();
    await user.type(input, '2');
    expect(onSubmit).toHaveBeenCalledWith('K7Q-4M2');
  });

  it('показує символи в окремих клітинках', async () => {
    const user = userEvent.setup();
    await wrap(<CodeEntryScreen onSubmit={jest.fn()} onBack={jest.fn()} />);
    await user.type(screen.getByLabelText('Код замовлення'), 'K7');
    expect(screen.getByTestId('code-cell-0')).toHaveTextContent('K');
    expect(screen.getByTestId('code-cell-1')).toHaveTextContent('7');
    expect(screen.getByTestId('code-cell-2')).toHaveTextContent('');
    // Д1: рамка порожньої клітинки — контрастна (outline, 4,5 : 1), не бліда outline-variant
    expect(screen.getByTestId('code-cell-3')).toHaveStyle({ borderColor: colors.light.outline, borderWidth: 1 });
    expect(screen.getByText('Ще 4 символи — і замовлення знайдеться саме')).toBeOnTheScreen();
  });
});

describe('Замовлення', () => {
  const handlers = () => ({ onIssued: jest.fn(), onClose: jest.fn(), onScan: jest.fn(), onManual: jest.fn() });

  it('знайдено: зелений банер, код, лот × кількість, сума; «Видати» видає', async () => {
    const h = handlers();
    const user = userEvent.setup();
    await wrap(<OrderScreen service={service()} pickupRef={{ confirmation_code: FIXTURE_ORDERS.awaiting.code }} {...h} />);
    expect(await screen.findByText('Оплачено. Можна видавати.')).toBeOnTheScreen();
    expect(screen.getByText('Код K7Q-4M2')).toBeOnTheScreen();
    expect(screen.getByText('Сет «Круасан + кава»')).toBeOnTheScreen();
    expect(screen.getByText('× 2')).toBeOnTheScreen();
    expect(screen.getAllByText('138,00 ₴').length).toBeGreaterThan(0);
    expect(screen.getByText(/^Забрати (сьогодні )?до \d\d:\d\d$/)).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Видати замовлення' }));
    await waitFor(() => expect(h.onIssued).toHaveBeenCalledWith(expect.objectContaining({ confirmation_code: 'K7Q-4M2', late: false })));
  });

  it('сюрприз: назва з категорією й мітка «Сюрприз», без складу (TC-11.9, PRD 4.13.2)', async () => {
    const base = service();
    const surprise = { ...base, lookup: async (ref: Parameters<typeof base.lookup>[0]) => ({ ...(await base.lookup(ref)), lot_name: 'Сюрприз · Випічка', is_surprise: true, surprise_hint: 'Випічка' }) };
    await wrap(<OrderScreen service={surprise} pickupRef={{ confirmation_code: FIXTURE_ORDERS.awaiting.code }} {...handlers()} />);
    expect(await screen.findByText('Випічка')).toBeOnTheScreen();
    expect(screen.queryByText('Сюрприз · Випічка')).toBeNull();
    expect(screen.getByTestId('surprise-tag')).toBeOnTheScreen();
  });

  it('звичайне замовлення — без мітки «Сюрприз»', async () => {
    await wrap(<OrderScreen service={service()} pickupRef={{ confirmation_code: FIXTURE_ORDERS.awaiting.code }} {...handlers()} />);
    expect(await screen.findByText('Сет «Круасан + кава»')).toBeOnTheScreen();
    expect(screen.queryByTestId('surprise-tag')).toBeNull();
  });

  it('після терміну: попередження; «Усе одно видати» видає з позначкою; «Не видавати» закриває', async () => {
    const h = handlers();
    const user = userEvent.setup();
    await wrap(<OrderScreen service={service()} pickupRef={{ confirmation_code: FIXTURE_ORDERS.late.code }} {...h} />);
    expect(await screen.findByText(/^Час видачі минув о \d\d:\d\d\. Перевірте, чи замовлення ще є і чи воно придатне\.$/)).toBeOnTheScreen();
    expect(screen.getByText(/^Треба було забрати до \d\d:\d\d$/)).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Видати замовлення' })).toBeNull();
    await user.press(screen.getByRole('button', { name: 'Не видавати' }));
    expect(h.onClose).toHaveBeenCalled();
    await user.press(screen.getByRole('button', { name: 'Усе одно видати' }));
    await waitFor(() => expect(h.onIssued).toHaveBeenCalledWith(expect.objectContaining({ late: true })));
  });

  it('уже видано: попередження з часом, видати не можна, «Сканувати наступне»', async () => {
    const h = handlers();
    const user = userEvent.setup();
    await wrap(<OrderScreen service={service()} pickupRef={{ token: FIXTURE_ORDERS.redeemed.token }} {...h} />);
    expect(await screen.findByText(/^Це замовлення вже видано (сьогодні )?о \d\d:\d\d\. Повторно видати не можна\.$/)).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: /видати/i })).toBeNull();
    await user.press(screen.getByRole('button', { name: 'Сканувати наступне' }));
    expect(h.onScan).toHaveBeenCalled();
  });

  it('видане після терміну: строк показано як минулий, а не «Забрати до»', async () => {
    const svc = service();
    await svc.redeem({ confirmation_code: FIXTURE_ORDERS.late.code }, { allowLate: true });
    await wrap(<OrderScreen service={svc} pickupRef={{ confirmation_code: FIXTURE_ORDERS.late.code }} {...handlers()} />);
    expect(await screen.findByText(/^Це замовлення вже видано/)).toBeOnTheScreen();
    expect(screen.getByText(/^Треба було забрати до \d\d:\d\d$/)).toBeOnTheScreen();
  });

  it('не знайдено: пояснення, «Сканувати ще раз» і «Ввести код вручну»', async () => {
    const h = handlers();
    const user = userEvent.setup();
    await wrap(<OrderScreen service={service()} pickupRef={{ confirmation_code: 'ZZZ-999' }} {...h} />);
    expect(await screen.findByText('Код не знайдено')).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Сканувати ще раз' }));
    expect(h.onScan).toHaveBeenCalled();
    await user.press(screen.getByRole('button', { name: 'Ввести код вручну' }));
    expect(h.onManual).toHaveBeenCalled();
  });

  it('повернене замовлення: «Замовлення повернено. Видавати його не потрібно.», без кнопки видачі (TC-13.1)', async () => {
    const base = service();
    const refunded = { ...base, lookup: async (ref: Parameters<typeof base.lookup>[0]) => ({ ...(await base.lookup(ref)), status: 'refunded' as const }) };
    await wrap(<OrderScreen service={refunded} pickupRef={{ confirmation_code: FIXTURE_ORDERS.awaiting.code }} {...handlers()} />);
    expect(await screen.findByText('Замовлення повернено. Видавати його не потрібно.')).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Видати замовлення' })).toBeNull();
  });

  it('замовлення повернули між переглядом і видачею (409 ORDER_REFUNDED) — той самий текст (TC-13.2)', async () => {
    const base = service();
    let refundedNow = false;
    const svc = {
      lookup: async (ref: Parameters<typeof base.lookup>[0]) => ({ ...(await base.lookup(ref)), ...(refundedNow ? { status: 'refunded' as const } : {}) }),
      redeem: () => {
        refundedNow = true;
        return Promise.reject(new PickupError('ORDER_REFUNDED'));
      },
    };
    const user = userEvent.setup();
    await wrap(<OrderScreen service={svc} pickupRef={{ confirmation_code: FIXTURE_ORDERS.awaiting.code }} {...handlers()} />);
    await user.press(await screen.findByRole('button', { name: 'Видати замовлення' }));
    expect(await screen.findByText('Замовлення повернено. Видавати його не потрібно.')).toBeOnTheScreen();
  });

  it('«Видати» вимикається на час запиту — друге натискання не видає вдруге', async () => {
    const h = handlers();
    const user = userEvent.setup();
    const svc = createMockBackend({ delayMs: 50 }).pickup;
    const redeem = jest.spyOn(svc, 'redeem');
    await wrap(<OrderScreen service={svc} pickupRef={{ confirmation_code: FIXTURE_ORDERS.awaiting.code }} {...h} />);
    const btn = await screen.findByRole('button', { name: 'Видати замовлення' });
    await user.press(btn);
    await user.press(btn);
    await waitFor(() => expect(h.onIssued).toHaveBeenCalledTimes(1));
    expect(redeem).toHaveBeenCalledTimes(1);
  });

  it('видача несе один ключ дії на екран: повтор після обриву — з тим самим ключем (PRD 8, TC-12.1)', async () => {
    const h = handlers();
    const user = userEvent.setup();
    const base = createMockBackend({ delayMs: 0 }).pickup;
    const keys: (string | undefined)[] = [];
    const orderIds: (string | undefined)[] = [];
    let failOnce = true;
    const svc = {
      lookup: base.lookup,
      redeem: (ref: Parameters<typeof base.redeem>[0], options: Parameters<typeof base.redeem>[1]) => {
        keys.push(options?.clientActionId);
        orderIds.push(options?.orderId);
        if (failOnce) {
          failOnce = false;
          return Promise.reject(new PickupError('NETWORK'));
        }
        return base.redeem(ref, options);
      },
    };
    await wrap(<OrderScreen service={svc} pickupRef={{ confirmation_code: FIXTURE_ORDERS.awaiting.code }} {...h} />);
    await user.press(await screen.findByRole('button', { name: 'Видати замовлення' }));
    await user.press(await screen.findByRole('button', { name: 'Спробувати ще раз' }));
    await user.press(await screen.findByRole('button', { name: 'Видати замовлення' }));
    await waitFor(() => expect(h.onIssued).toHaveBeenCalledTimes(1));
    expect(keys).toHaveLength(2);
    expect(keys[0]).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(keys[1]).toBe(keys[0]);
    // Сервер видає лише те замовлення, яке касир бачив на екрані (FR-8.18).
    expect(orderIds).toEqual([expect.any(String), orderIds[0]]);
  });

  it('немає звʼязку — пояснення й повтор', async () => {
    await wrap(<OrderScreen service={createMockBackend({ delayMs: 0, fail: true }).pickup} pickupRef={{ confirmation_code: FIXTURE_ORDERS.awaiting.code }} {...handlers()} />);
    expect(await screen.findByText('Немає звʼязку')).toBeOnTheScreen();
    expect(screen.getByText('Не вдалося перевірити замовлення. Перевірте звʼязок і спробуйте ще раз.')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Спробувати ще раз' })).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Сканувати ще раз' })).toBeOnTheScreen();
  });
});

describe('Видано', () => {
  it('код, час і «Сканувати наступне»', async () => {
    const onNext = jest.fn();
    const user = userEvent.setup();
    const at = new Date(2026, 10, 15, 20, 14).toISOString();
    await wrap(<IssuedScreen redemption={{ order_id: 'o', confirmation_code: 'K7Q-4M2', lot_name: 'Сет', quantity: 2, redeemed_at: at, late: false }} onNext={onNext} />);
    expect(screen.getByText('Видано')).toBeOnTheScreen();
    expect(screen.getByText('Замовлення K7Q-4M2 видано о 20:14. Запис додано в журнал.')).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Сканувати наступне' }));
    expect(onNext).toHaveBeenCalled();
  });

  it('видано після терміну — це сказано окремо', async () => {
    const at = new Date(2026, 10, 15, 21, 30).toISOString();
    await wrap(<IssuedScreen redemption={{ order_id: 'o', confirmation_code: 'L8T-3P5', lot_name: 'Кіш', quantity: 1, redeemed_at: at, late: true }} onNext={jest.fn()} />);
    expect(screen.getByText('Замовлення L8T-3P5 видано о 21:30 після терміну. Запис додано в журнал.')).toBeOnTheScreen();
  });
});

describe('Зауваження Марії (2026-12-10)', () => {
  beforeEach(() => { mockPermission.granted = true; });

  it('«Код вручну»: поле коду — одразу під карткою-поясненням, а не внизу', async () => {
    await wrap(<CodeEntryScreen onSubmit={jest.fn()} onBack={jest.fn()} />);
    const field = screen.getByTestId('code-field');
    // Поле в тому ж блоці, що й пояснення, з відступом 16; кнопка — окремо внизу.
    expect(within(field.parent!).getByText('Код під QR-кодом')).toBeOnTheScreen();
    expect(field).toHaveStyle({ marginTop: 16 });
    expect(within(field.parent!).queryByRole('button', { name: 'Знайти замовлення' })).toBeNull();
  });

  it('«Видача» без камери: дії одразу під текстом порожнього стану', async () => {
    mockPermission.granted = false;
    await wrap(<ScannerScreen active onScanned={jest.fn()} onManual={jest.fn()} />);
    const actions = screen.getByTestId('empty-state-actions');
    expect(within(actions).getByRole('button', { name: 'Дозволити камеру' })).toBeOnTheScreen();
    expect(within(actions).getByRole('button', { name: 'Ввести код вручну' })).toBeOnTheScreen();
  });

  it('«Код не знайдено» і «Видано»: дії під текстом порожнього стану', async () => {
    await wrap(<OrderScreen service={service()} pickupRef={{ confirmation_code: 'ZZZ-999' }} onIssued={jest.fn()} onClose={jest.fn()} onScan={jest.fn()} onManual={jest.fn()} />);
    await screen.findByText('Код не знайдено');
    expect(within(screen.getByTestId('empty-state-actions')).getByRole('button', { name: 'Сканувати ще раз' })).toBeOnTheScreen();
    screen.unmount();
    await wrap(<IssuedScreen redemption={{ order_id: 'o', confirmation_code: 'K7Q-4M2', lot_name: 'Сет', quantity: 2, redeemed_at: new Date().toISOString(), late: false }} onNext={jest.fn()} />);
    expect(within(screen.getByTestId('empty-state-actions')).getByRole('button', { name: 'Сканувати наступне' })).toBeOnTheScreen();
  });
});
