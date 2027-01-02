import { StyleSheet } from 'react-native';
import { act, fireEvent, render, screen, userEvent, waitFor, within } from '@testing-library/react-native';
import type { ReactElement } from 'react';
import { createMockBackend } from '../../../data/mockStore';
import { StaffError } from '../../../data/staff';
import { ThemeProvider } from '../../../theme';
import { CashierScreen } from '../CashierScreen';
import { NewCashierScreen } from '../NewCashierScreen';
import { StaffScreen } from '../StaffScreen';

jest.mock('react-native/Libraries/Utilities/useColorScheme', () => ({ __esModule: true, default: () => 'light' }));

const wrap = (ui: ReactElement) => render(<ThemeProvider>{ui}</ThemeProvider>);
const make = (staff: 'ok' | 'none' = 'ok') => createMockBackend({ delayMs: 0, staff }).staff;

describe('Персонал', () => {
  const setup = async (opts: { staff?: 'ok' | 'none'; added?: string } = {}) => {
    const service = make(opts.staff);
    const props = { onBack: jest.fn(), onAdd: jest.fn(), onOpen: jest.fn() };
    const user = userEvent.setup();
    await wrap(<StaffScreen service={service} added={opts.added} {...props} />);
    return { service, user, ...props };
  };

  it('картки касирів: ініціали, імʼя, статус і перемикач, без логіна; адміністратора немає', async () => {
    await setup();
    expect(await screen.findByText('Олена Коваль')).toBeOnTheScreen();
    expect(screen.getByRole('header', { name: 'Персонал' })).toBeOnTheScreen();
    expect(screen.getByText('ОК', { includeHiddenElements: true })).toBeOnTheScreen();
    expect(screen.queryByText('cashier.olena')).toBeNull();
    expect(screen.queryByText('Марія Гнатюк')).toBeNull();
    expect(screen.getAllByText('Активний')).toHaveLength(2);
    expect(screen.getAllByText('Вимкнений')).toHaveLength(1);
    expect(screen.getByRole('switch', { name: 'Олена Коваль може входити' })).toBeChecked();
    expect(screen.getByRole('switch', { name: 'Ігор Савчук може входити' })).not.toBeChecked();
    expect(screen.getByText(/Вимкнений касир не зможе увійти в застосунок/)).toBeOnTheScreen();
    // П13: картка відкривається — праворуч шеврон, як у рядках налаштувань
    expect(screen.getAllByTestId('icon-chevron_right', { includeHiddenElements: true })).toHaveLength(3);
  });

  it('вимкнення — після підтвердження в діалозі', async () => {
    const { user, service } = await setup();
    const spy = jest.spyOn(service, 'update');
    const sw = await screen.findByRole('switch', { name: 'Олена Коваль може входити' });
    await act(async () => { fireEvent(sw, 'valueChange', false); });
    expect(screen.getByText('Вимкнути обліковий запис?')).toBeOnTheScreen();
    expect(screen.getByText(/Олена Коваль не зможе увійти в застосунок/)).toBeOnTheScreen();
    // Для вимкнення людини — та сама іконка, що в інших діалогах (рішення Марії).
    expect(within(screen.getByTestId('confirm-dialog-icon')).getByTestId('icon-person_off', { includeHiddenElements: true })).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Вимкнути' }));
    await waitFor(() => expect(spy).toHaveBeenCalledWith('staff-cashier.olena', { is_active: false }));
    await waitFor(() => expect(screen.getByRole('switch', { name: 'Олена Коваль може входити' })).not.toBeChecked());
    expect(screen.getAllByText('Вимкнений')).toHaveLength(2);
  });

  it('«Скасувати» лишає касира активним', async () => {
    const { user, service } = await setup();
    const spy = jest.spyOn(service, 'update');
    const sw = await screen.findByRole('switch', { name: 'Олена Коваль може входити' });
    await act(async () => { fireEvent(sw, 'valueChange', false); });
    await user.press(screen.getByRole('button', { name: 'Скасувати' }));
    expect(spy).not.toHaveBeenCalled();
    expect(screen.getByRole('switch', { name: 'Олена Коваль може входити' })).toBeChecked();
  });

  it('увімкнення — одразу, без діалогу', async () => {
    const { service } = await setup();
    const spy = jest.spyOn(service, 'update');
    const sw = await screen.findByRole('switch', { name: 'Ігор Савчук може входити' });
    await act(async () => { fireEvent(sw, 'valueChange', true); });
    await waitFor(() => expect(spy).toHaveBeenCalledWith('staff-cashier.ihor', { is_active: true }));
    expect(screen.queryByText('Вимкнути обліковий запис?')).toBeNull();
  });

  it('«Додати касира» і відкриття картки касира', async () => {
    const { user, onAdd, onOpen } = await setup();
    await user.press(await screen.findByRole('button', { name: 'Додати касира' }));
    expect(onAdd).toHaveBeenCalled();
    await user.press(screen.getByRole('button', { name: 'Анна Мельник, Активний' }));
    expect(onOpen).toHaveBeenCalledWith('staff-cashier.anna');
  });

  it('порожній стан', async () => {
    const { user, onAdd } = await setup({ staff: 'none' });
    expect(await screen.findByText('Ще немає касирів')).toBeOnTheScreen();
    expect(screen.getByText('Додайте касира — він увійде в застосунок зі своїм логіном і тимчасовим паролем.')).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Додати касира' }));
    expect(onAdd).toHaveBeenCalled();
  });

  it('сповіщення після додавання', async () => {
    await setup({ added: 'Тарас Бондар' });
    expect(await screen.findByText('Касира «Тарас Бондар» додано')).toBeOnTheScreen();
  });

  it('знеособлений касир — без логіна й перемикача', async () => {
    const service = make();
    await service.anonymize('staff-cashier.anna');
    await wrap(<StaffScreen service={service} onBack={jest.fn()} onAdd={jest.fn()} onOpen={jest.fn()} />);
    expect(await screen.findByText('Знеособлений працівник')).toBeOnTheScreen();
    expect(screen.getByText('Знеособлений')).toBeOnTheScreen();
    expect(screen.queryByText(/^anonymized-/)).toBeNull();
    expect(screen.getAllByRole('switch')).toHaveLength(2);
  });

  it('немає звʼязку — повтор', async () => {
    const service = createMockBackend({ delayMs: 0, fail: true }).staff;
    await wrap(<StaffScreen service={service} onBack={jest.fn()} onAdd={jest.fn()} onOpen={jest.fn()} />);
    expect(await screen.findByText('Не вдалося завантажити персонал')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Спробувати ще раз' })).toBeOnTheScreen();
  });
});

describe('Новий касир', () => {
  const setup = async () => {
    const service = make();
    const props = { onClose: jest.fn(), onCreated: jest.fn() };
    const user = userEvent.setup();
    await wrap(<NewCashierScreen service={service} {...props} />);
    return { service, user, ...props };
  };
  const fill = async (user: ReturnType<typeof userEvent.setup>, login = 'cashier.taras', password = 'Hlib-Zhyto-2026') => {
    await user.type(screen.getByLabelText("Імʼя"), 'Тарас Бондар');
    await user.type(screen.getByLabelText('Логін'), login);
    await user.type(screen.getByLabelText('Тимчасовий пароль'), password);
  };

  it('403 — пояснення про доступ, а не про звʼязок', async () => {
    const { user, service } = await setup();
    jest.spyOn(service, 'create').mockRejectedValueOnce(new StaffError('FORBIDDEN'));
    await fill(user);
    await user.press(screen.getByRole('button', { name: 'Додати касира' }));
    expect(await screen.findByText('Немає доступу до цієї дії. Увійдіть під іншим обліковим записом.')).toBeOnTheScreen();
  });

  it('банер, поля й підказки', async () => {
    const { user, onClose } = await setup();
    expect(screen.getByRole('header', { name: 'Новий касир' })).toBeOnTheScreen();
    expect(screen.getByText('Касир увійде з цим логіном і паролем. Передайте їх особисто: пароль потім не буде видно.')).toBeOnTheScreen();
    expect(screen.getByText('Латинські літери, цифри, крапка, дефіс або підкреслення')).toBeOnTheScreen();
    expect(screen.getByText('Щонайменше 12 символів')).toBeOnTheScreen();
    // однаковий проміжок між полями й жодного порожнього місця під полем без підказки
    expect(screen.getByTestId('cashier-fields')).toHaveStyle({ gap: 8 });
    expect(screen.queryByTestId('hint-display_name', { includeHiddenElements: true })).toBeNull();
    // у підказки немає нижнього відступу — після неї той самий проміжок, що й між полями
    expect(StyleSheet.flatten(screen.getByTestId('hint-login').props.style).paddingBottom).toBeUndefined();
    await user.press(screen.getByRole('button', { name: 'Закрити' }));
    expect(onClose).toHaveBeenCalled();
  });

  it('короткий пароль — помилка з кількістю символів, запиту немає', async () => {
    const { user, service } = await setup();
    const spy = jest.spyOn(service, 'create');
    await fill(user, 'cashier.taras', 'Hlib-26');
    await user.press(screen.getByRole('button', { name: 'Додати касира' }));
    expect(screen.getByText('Щонайменше 12 символів · зараз 7')).toBeOnTheScreen();
    expect(spy).not.toHaveBeenCalled();
  });

  it('зайнятий логін', async () => {
    const { user } = await setup();
    await fill(user, 'cashier.olena');
    await user.press(screen.getByRole('button', { name: 'Додати касира' }));
    expect(await screen.findByText('Цей логін уже зайнятий. Вигадайте інший.')).toBeOnTheScreen();
  });

  it('пароль можна показати й сховати', async () => {
    const { user } = await setup();
    const input = screen.getByLabelText('Тимчасовий пароль');
    expect(input).toHaveProp('secureTextEntry', true);
    await user.press(screen.getByRole('button', { name: 'Показати пароль' }));
    expect(screen.getByLabelText('Тимчасовий пароль')).toHaveProp('secureTextEntry', false);
    expect(screen.getByRole('button', { name: 'Сховати пароль' })).toBeOnTheScreen();
  });

  it('«Згенерувати пароль» вставляє надійний пароль і показує його (П24)', async () => {
    const { user } = await setup();
    await user.press(screen.getByRole('button', { name: 'Згенерувати пароль' }));
    const input = screen.getByLabelText('Тимчасовий пароль');
    expect(input.props.value).toMatch(/^[a-z2-9]{4}(-[a-z2-9]{4}){3}$/);
    expect(input).toHaveProp('secureTextEntry', false);
  });

  it('телефон не пропонує зберегти чи підставити пароль адміністратора', async () => {
    await setup();
    for (const label of ["Імʼя", 'Логін', 'Тимчасовий пароль']) {
      expect(screen.getByLabelText(label)).toHaveProp('textContentType', 'none');
      expect(screen.getByLabelText(label)).toHaveProp('autoComplete', 'off');
    }
  });

  it('створює касира', async () => {
    const { user, onCreated, service } = await setup();
    await fill(user);
    await user.press(screen.getByRole('button', { name: 'Додати касира' }));
    await waitFor(() => expect(onCreated).toHaveBeenCalledWith(expect.objectContaining({ display_name: 'Тарас Бондар', login: 'cashier.taras', role: 'cashier', is_active: true })));
    expect((await service.list()).some((s) => s.login === 'cashier.taras')).toBe(true);
  });
});

describe('Касир (знеособлення)', () => {
  const setup = async () => {
    const service = make();
    const props = { onBack: jest.fn(), onAnonymized: jest.fn() };
    const user = userEvent.setup();
    await wrap(<CashierScreen service={service} staffId="staff-cashier.anna" {...props} />);
    await screen.findByText('Анна Мельник');
    return { service, user, ...props };
  };

  it('дані касира й пояснення про знеособлення', async () => {
    await setup();
    expect(screen.getByText('cashier.anna')).toBeOnTheScreen();
    expect(screen.getByText('Активний')).toBeOnTheScreen();
    expect(screen.getByText(/Імʼя й логін буде стерто назавжди/)).toBeOnTheScreen();
  });

  it('знеособлення — лише після підтвердження', async () => {
    const { user, service, onAnonymized } = await setup();
    const spy = jest.spyOn(service, 'anonymize');
    await user.press(screen.getByRole('button', { name: 'Знеособити' }));
    const dialog = screen.getByTestId('anonymize-dialog');
    expect(within(dialog).getByText('Знеособити касира?')).toBeOnTheScreen();
    await user.press(within(dialog).getByRole('button', { name: 'Скасувати' }));
    expect(spy).not.toHaveBeenCalled();
    await user.press(screen.getAllByRole('button', { name: 'Знеособити' })[0]);
    await user.press(within(screen.getByTestId('anonymize-dialog')).getByRole('button', { name: 'Знеособити' }));
    await waitFor(() => expect(onAnonymized).toHaveBeenCalled());
    expect(spy).toHaveBeenCalledWith('staff-cashier.anna');
    expect((await service.list()).find((s) => s.id === 'staff-cashier.anna')?.display_name).toBe('Знеособлений працівник');
  });

  it('вже знеособлений — без кнопки', async () => {
    const service = make();
    await service.anonymize('staff-cashier.anna');
    await wrap(<CashierScreen service={service} staffId="staff-cashier.anna" onBack={jest.fn()} onAnonymized={jest.fn()} />);
    expect(await screen.findByText('Знеособлений працівник')).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Знеособити' })).toBeNull();
  });
});
