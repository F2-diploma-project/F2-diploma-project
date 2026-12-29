import AsyncStorage from '@react-native-async-storage/async-storage';
import { FiscalError } from '../../../data/fiscal';
import { createMockFiscalService } from '../../../data/mockFiscal';
import { act, fireEvent, render, screen, userEvent, waitFor, within } from '@testing-library/react-native';
import type { ReactElement } from 'react';
import { createMockBackend } from '../../../data/mockStore';
import { PricingError } from '../../../data/pricing';
import { loadNotificationPrefs } from '../../../data/settings';
import { ThemeProvider } from '../../../theme';
import { HelpScreen } from '../HelpScreen';
import { NotificationsScreen } from '../NotificationsScreen';
import { PricingSettingsScreen } from '../PricingSettingsScreen';
import { ProfileScreen } from '../ProfileScreen';

jest.mock('react-native/Libraries/Utilities/useColorScheme', () => ({ __esModule: true, default: () => 'light' }));

const wrap = (ui: ReactElement) => render(<ThemeProvider>{ui}</ThemeProvider>);
const handlers = () => ({ onNotifications: jest.fn(), onHelp: jest.fn(), onSignOut: jest.fn() });

describe('Профіль касира', () => {
  it('картка працівника: ініціали, ім’я, роль, заклад', async () => {
    await wrap(<ProfileScreen login="cashier.olena" service={createMockBackend({ delayMs: 0 }).profile} {...handlers()} />);
    expect(await screen.findByText('Олена Коваль')).toBeOnTheScreen();
    expect(screen.getByText('ОК')).toBeOnTheScreen();
    expect(screen.getByText('Касир')).toBeOnTheScreen();
    expect(screen.getByText('Пекарня «Жито»')).toBeOnTheScreen();
  });

  it('«Сьогодні»: власні лоти й видані замовлення з правильними закінченнями', async () => {
    await wrap(<ProfileScreen login="cashier.olena" service={createMockBackend({ delayMs: 0 }).profile} {...handlers()} />);
    expect(await screen.findByText('Сьогодні')).toBeOnTheScreen();
    expect(await screen.findByLabelText('4 лоти опубліковано')).toBeOnTheScreen();
    expect(screen.getByLabelText('1 замовлення видано')).toBeOnTheScreen();
  });

  it('тема перемикається на місці', async () => {
    const user = userEvent.setup();
    await wrap(<ProfileScreen login="cashier.olena" service={createMockBackend({ delayMs: 0 }).profile} {...handlers()} />);
    await screen.findByText('Олена Коваль');
    expect(screen.getByRole('tab', { name: 'Як у системі' })).toBeSelected();
    await user.press(screen.getByRole('tab', { name: 'Темна' }));
    expect(screen.getByRole('tab', { name: 'Темна' })).toBeSelected();
  });

  it('«Сповіщення», «Допомога», «Вийти»', async () => {
    const h = handlers();
    const user = userEvent.setup();
    await wrap(<ProfileScreen login="cashier.olena" service={createMockBackend({ delayMs: 0 }).profile} {...h} />);
    await screen.findByText('Олена Коваль');
    await user.press(screen.getByRole('button', { name: /^Сповіщення/ }));
    await user.press(screen.getByRole('button', { name: /^Допомога/ }));
    await user.press(screen.getByRole('button', { name: 'Вийти' }));
    expect(h.onNotifications).toHaveBeenCalled();
    expect(h.onHelp).toHaveBeenCalled();
    // П21: вихід — лише після підтвердження
    expect(h.onSignOut).not.toHaveBeenCalled();
    expect(screen.getByText('Вийти з облікового запису?')).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Скасувати' }));
    expect(h.onSignOut).not.toHaveBeenCalled();
    await user.press(screen.getAllByRole('button', { name: 'Вийти' })[0]);
    await user.press(within(screen.getByTestId('sign-out-dialog')).getByRole('button', { name: 'Вийти' }));
    expect(h.onSignOut).toHaveBeenCalled();
  });

  it('версія внизу', async () => {
    await wrap(<ProfileScreen login="cashier.olena" service={createMockBackend({ delayMs: 0 }).profile} {...handlers()} />);
    expect(await screen.findByText(/^Версія \d+\.\d+/)).toBeOnTheScreen();
  });

  it('немає зв’язку — пояснення й повтор; налаштування й «Вийти» доступні', async () => {
    await wrap(<ProfileScreen login="cashier.olena" service={createMockBackend({ delayMs: 0, fail: true }).profile} {...handlers()} />);
    expect(await screen.findByText('Не вдалося завантажити профіль')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Спробувати ще раз' })).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Вийти' })).toBeOnTheScreen();
  });
});

describe('Сповіщення', () => {
  beforeEach(() => AsyncStorage.clear());

  it('за замовчуванням обидва перемикачі ввімкнено; вибір зберігається на телефоні', async () => {
    await wrap(<NotificationsScreen onBack={jest.fn()} />);
    const orders = await screen.findByRole('switch', { name: /^Нові замовлення/ });
    const drafts = screen.getByRole('switch', { name: /^Готові чернетки з фото/ });
    await waitFor(() => expect(orders).toBeChecked());
    expect(drafts).toBeChecked();
    await act(async () => { fireEvent(drafts, 'valueChange', false); });
    await waitFor(() => expect(screen.getByRole('switch', { name: /^Готові чернетки з фото/ })).not.toBeChecked());
    await waitFor(async () => expect((await loadNotificationPrefs()).drafts).toBe(false));
    expect(screen.getByText(/Сповіщення приходять лише на цей телефон/)).toBeOnTheScreen();
  });

  it('стрілка «Назад»', async () => {
    const onBack = jest.fn();
    const user = userEvent.setup();
    await wrap(<NotificationsScreen onBack={onBack} />);
    await user.press(screen.getByRole('button', { name: 'Назад' }));
    expect(onBack).toHaveBeenCalled();
  });
});

describe('Допомога', () => {
  it('три розділи інструкцій і «Назад»', async () => {
    const onBack = jest.fn();
    const user = userEvent.setup();
    await wrap(<HelpScreen onBack={onBack} />);
    expect(screen.getByRole('header', { name: 'Допомога' })).toBeOnTheScreen();
    expect(screen.getByText('Як опублікувати лоти')).toBeOnTheScreen();
    expect(screen.getByText('Як видати замовлення')).toBeOnTheScreen();
    expect(screen.getByText('Якщо щось пішло не так')).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Назад' }));
    expect(onBack).toHaveBeenCalled();
  });
});

describe('Налаштування адміністратора', () => {
  const admin = (extra: Partial<Parameters<typeof ProfileScreen>[0]> = {}, pos: 'connected' | 'none' = 'connected', staff: 'ok' | 'none' = 'ok') => {
    const backend = createMockBackend({ delayMs: 0, pos, staff });
    return <ProfileScreen variant="admin" login="admin.maria" service={backend.profile} posService={backend.pos} staffService={backend.staff} onStaff={jest.fn()} onPos={jest.fn()} onPricing={jest.fn()} {...handlers()} {...extra} />;
  };

  it('рядок «Персонал»: скільки касирів і скільки вимкнено', async () => {
    const onStaff = jest.fn();
    const user = userEvent.setup();
    await wrap(admin({ onStaff }));
    await user.press(await screen.findByRole('button', { name: 'Персонал, 3 касири · 1 вимкнений' }));
    expect(onStaff).toHaveBeenCalled();
  });

  it('рядок «Персонал» без касирів', async () => {
    await wrap(admin({}, 'connected', 'none'));
    expect(await screen.findByRole('button', { name: 'Персонал, Ще немає касирів' })).toBeOnTheScreen();
  });

  it('заголовок «Налаштування», роль, без підсумку «Сьогодні»', async () => {
    await wrap(admin());
    expect(await screen.findByText('Марія Гнатюк')).toBeOnTheScreen();
    expect(screen.getByRole('header', { name: 'Налаштування' })).toBeOnTheScreen();
    expect(screen.getByText('Адміністратор')).toBeOnTheScreen();
    expect(screen.queryByText('Сьогодні')).toBeNull();
  });

  it('«Каса» зі станом підключення; рядка «Імпорт залишків» більше немає', async () => {
    const onPos = jest.fn();
    const user = userEvent.setup();
    await wrap(admin({ onPos }));
    await user.press(await screen.findByRole('button', { name: 'Каса, Poster · підключено' }));
    expect(onPos).toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: /^Імпорт залишків/ })).toBeNull();
    expect(screen.getByRole('button', { name: 'Сповіщення, Замовлення, чернетки й помилки каси' })).toBeOnTheScreen();
  });

  it('TC-12.6: рядок «Ціни лотів» відкриває екран; є й без підключеної каси', async () => {
    const onPricing = jest.fn();
    const user = userEvent.setup();
    await wrap(admin({ onPricing }, 'none'));
    await user.press(await screen.findByRole('button', { name: 'Ціни лотів, Знижка й мінімальна націнка' }));
    expect(onPricing).toHaveBeenCalled();
  });

  it('каса не підключена', async () => {
    await wrap(admin({}, 'none'));
    expect(await screen.findByRole('button', { name: 'Каса, Не підключено' })).toBeOnTheScreen();
  });

  it('«Фіскальні чеки»: стан каси Checkbox і перехід на екран', async () => {
    const onFiscal = jest.fn();
    const user = userEvent.setup();
    const fiscalService = createMockFiscalService({ delayMs: 0 });
    await wrap(admin({ fiscalService, onFiscal }));
    await user.press(await screen.findByRole('button', { name: 'Фіскальні чеки, Не підключено' }));
    expect(onFiscal).toHaveBeenCalled();
  });

  it('«Фіскальні чеки» після підключення каси', async () => {
    const fiscalService = createMockFiscalService({ delayMs: 0 });
    await fiscalService.connect({ license_key: 'lic-key-123456', pin_code: '1234' });
    await wrap(admin({ fiscalService, onFiscal: jest.fn() }));
    expect(await screen.findByRole('button', { name: 'Фіскальні чеки, Каса Checkbox підключена' })).toBeOnTheScreen();
  });

  it('модуль чеків вимкнено (404) — рядка «Фіскальні чеки» немає, інші рядки є', async () => {
    const fiscalService = { ...createMockFiscalService({ delayMs: 0 }), get: () => Promise.reject(new FiscalError('MODULE_OFF')) };
    await wrap(admin({ fiscalService, onFiscal: jest.fn() }));
    expect(await screen.findByRole('button', { name: 'Каса, Poster · підключено' })).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Ціни лотів, Знижка й мінімальна націнка' })).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: /^Фіскальні чеки/ })).toBeNull();
  });

  it('у касира рядка «Фіскальні чеки» немає', async () => {
    await wrap(<ProfileScreen login="cashier.olena" service={createMockBackend({ delayMs: 0 }).profile} fiscalService={createMockFiscalService({ delayMs: 0 })} {...handlers()} />);
    await screen.findByText('Олена Коваль');
    expect(screen.queryByRole('button', { name: /^Фіскальні чеки/ })).toBeNull();
  });
});

describe('Ціни лотів (TC-12.6)', () => {
  const open = async (over: Partial<Parameters<typeof PricingSettingsScreen>[0]> = {}) => {
    const backend = createMockBackend({ delayMs: 0 });
    const props = { onBack: jest.fn(), onSaved: jest.fn() };
    await wrap(<PricingSettingsScreen service={backend.pricing} {...props} {...over} />);
    await screen.findByLabelText('Знижка закладу, %');
    return { backend, ...props, user: userEvent.setup() };
  };

  it('у касира рядка «Ціни лотів» немає', async () => {
    await wrap(<ProfileScreen login="cashier.olena" service={createMockBackend({ delayMs: 0 }).profile} {...handlers()} />);
    await screen.findByText('Олена Коваль');
    expect(screen.queryByRole('button', { name: /^Ціни лотів/ })).toBeNull();
  });

  it('заголовок, типові значення 50 і 0, підказки', async () => {
    await open();
    expect(screen.getByRole('header', { name: 'Ціни лотів' })).toBeOnTheScreen();
    expect(screen.getByLabelText('Знижка закладу, %')).toHaveDisplayValue('50');
    expect(screen.getByLabelText('Мінімальна націнка над собівартістю, %')).toHaveDisplayValue('0');
    expect(screen.getByText('Діє, якщо в позиції меню не задано свою знижку')).toBeOnTheScreen();
    expect(screen.getByText('Ціна лота не буде нижчою за собівартість плюс цю націнку')).toBeOnTheScreen();
  });

  it('значення зберігаються через сервіс і відображаються після повторного відкриття', async () => {
    const { backend, user, onSaved } = await open();
    const spy = jest.spyOn(backend.pricing, 'update');
    await user.clear(screen.getByLabelText('Знижка закладу, %'));
    await user.type(screen.getByLabelText('Знижка закладу, %'), '40');
    await user.clear(screen.getByLabelText('Мінімальна націнка над собівартістю, %'));
    await user.type(screen.getByLabelText('Мінімальна націнка над собівартістю, %'), '15');
    await user.press(screen.getByRole('button', { name: 'Зберегти' }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(spy).toHaveBeenCalledWith({ lot_discount_percent: 40, min_markup_percent: 15 });
    expect(await backend.pricing.get()).toEqual({ lot_discount_percent: 40, min_markup_percent: 15 });
  });

  it.each([['9'], ['91'], ['']])('знижка закладу «%s» — помилка, не зберігає', async (value) => {
    const { backend, user, onSaved } = await open();
    const spy = jest.spyOn(backend.pricing, 'update');
    await user.clear(screen.getByLabelText('Знижка закладу, %'));
    if (value) await user.type(screen.getByLabelText('Знижка закладу, %'), value);
    await user.press(screen.getByRole('button', { name: 'Зберегти' }));
    expect(await screen.findByText('Від 10 до 90')).toBeOnTheScreen();
    expect(spy).not.toHaveBeenCalled();
    expect(onSaved).not.toHaveBeenCalled();
  });

  it('мінімальна націнка 101 — помилка; 100 і 0 — дозволено', async () => {
    const { backend, user } = await open();
    const spy = jest.spyOn(backend.pricing, 'update');
    await user.clear(screen.getByLabelText('Мінімальна націнка над собівартістю, %'));
    await user.type(screen.getByLabelText('Мінімальна націнка над собівартістю, %'), '101');
    await user.press(screen.getByRole('button', { name: 'Зберегти' }));
    expect(await screen.findByText('Від 0 до 100')).toBeOnTheScreen();
    expect(spy).not.toHaveBeenCalled();
    await user.clear(screen.getByLabelText('Мінімальна націнка над собівартістю, %'));
    await user.type(screen.getByLabelText('Мінімальна націнка над собівартістю, %'), '100');
    await user.press(screen.getByRole('button', { name: 'Зберегти' }));
    await waitFor(() => expect(spy).toHaveBeenCalledWith({ lot_discount_percent: 50, min_markup_percent: 100 }));
  });

  it('збій збереження — повне речення, екран лишається', async () => {
    const { backend, user, onSaved } = await open();
    jest.spyOn(backend.pricing, 'update').mockRejectedValueOnce(new PricingError('NETWORK'));
    await user.press(screen.getByRole('button', { name: 'Зберегти' }));
    expect(await screen.findByText('Не вдалося зберегти. Перевірте звʼязок і спробуйте ще раз.')).toBeOnTheScreen();
    expect(onSaved).not.toHaveBeenCalled();
  });

  it('немає зв’язку при завантаженні — «Спробувати ще раз»', async () => {
    const backend = createMockBackend({ delayMs: 0 });
    jest.spyOn(backend.pricing, 'get').mockRejectedValueOnce(new PricingError('NETWORK'));
    await wrap(<PricingSettingsScreen service={backend.pricing} onBack={jest.fn()} onSaved={jest.fn()} />);
    expect(await screen.findByRole('button', { name: 'Спробувати ще раз' })).toBeOnTheScreen();
  });

  it('«Назад»', async () => {
    const { user, onBack } = await open();
    await user.press(screen.getByRole('button', { name: 'Назад' }));
    expect(onBack).toHaveBeenCalled();
  });
});

describe('Сповіщення адміністратора', () => {
  beforeEach(() => AsyncStorage.clear());

  it('третій перемикач «Помилки імпорту з каси» зберігається', async () => {
    await wrap(<NotificationsScreen admin onBack={jest.fn()} />);
    const sw = await screen.findByRole('switch', { name: 'Помилки імпорту з каси, Коли залишки з каси не вдалося завантажити' });
    await waitFor(() => expect(sw).toBeChecked());
    await act(async () => { fireEvent(sw, 'valueChange', false); });
    await waitFor(async () => expect((await loadNotificationPrefs()).importErrors).toBe(false));
  });

  it('у касира третього перемикача немає', async () => {
    await wrap(<NotificationsScreen onBack={jest.fn()} />);
    await screen.findByLabelText(/^Нові замовлення/);
    expect(screen.queryByLabelText(/^Помилки імпорту з каси/)).toBeNull();
  });
});

describe('Зауваження Марії (2026-12-10)', () => {
  it('картки показників «Сьогодні» — однакової висоти (ряд розтягує обидві)', async () => {
    await wrap(<ProfileScreen login="cashier.olena" service={createMockBackend({ delayMs: 0 }).profile} {...handlers()} />);
    expect(await screen.findByTestId('metrics-row')).toHaveStyle({ flexDirection: 'row', alignItems: 'stretch' });
    for (const m of screen.getAllByTestId('metric')) expect(m).toHaveStyle({ flex: 1 });
  });
});
