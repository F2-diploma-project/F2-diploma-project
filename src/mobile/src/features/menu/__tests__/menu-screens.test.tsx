import { render, screen, userEvent, waitFor, within } from '@testing-library/react-native';
import type { ReactElement } from 'react';
import { MenuError, type MenuService } from '../../../data/menu';
import { createMockBackend } from '../../../data/mockStore';
import { ThemeProvider } from '../../../theme';
import { MenuItemScreen } from '../MenuItemScreen';
import { MenuScreen } from '../MenuScreen';

jest.mock('react-native/Libraries/Utilities/useColorScheme', () => ({ __esModule: true, default: () => 'light' }));

const wrap = (ui: ReactElement) => render(<ThemeProvider>{ui}</ThemeProvider>);
const menuServices = (b: ReturnType<typeof createMockBackend>) => ({ service: b.menu, posService: b.pos });
const handlers = () => ({ onOpenItem: jest.fn(), onAddManual: jest.fn(), onConnectPos: jest.fn() });

describe('Меню', () => {
  it('позиції з фото, ціною й міткою джерела; банер про касу', async () => {
    await wrap(<MenuScreen {...menuServices(createMockBackend({ delayMs: 0 }))} {...handlers()} />);
    expect(await screen.findByRole('button', { name: 'Круасан з мигдалем, 95,00 ₴, з каси' })).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Лимонад домашній, 65,00 ₴, вручну' })).toBeOnTheScreen();
    expect(screen.getByText(/Меню й залишки підтягуються з каси Poster/)).toBeOnTheScreen();
    expect(screen.getByRole('header', { name: 'Меню' })).toBeOnTheScreen();
  });

  it('фільтр за категорією', async () => {
    const user = userEvent.setup();
    await wrap(<MenuScreen {...menuServices(createMockBackend({ delayMs: 0 }))} {...handlers()} />);
    await screen.findByText('Круасан з мигдалем');
    expect(screen.getByRole('radio', { name: 'Усе' })).toBeChecked();
    await user.press(screen.getByRole('radio', { name: 'Напої' }));
    expect(screen.getByRole('radio', { name: 'Напої' })).toBeChecked();
    expect(screen.getByText('Кава фільтр')).toBeOnTheScreen();
    expect(screen.queryByText('Круасан з мигдалем')).toBeNull();
  });

  it('пошук за назвою в шапці, порожній результат і вихід', async () => {
    const user = userEvent.setup();
    await wrap(<MenuScreen {...menuServices(createMockBackend({ delayMs: 0 }))} {...handlers()} />);
    await screen.findByText('Круасан з мигдалем');
    await user.press(screen.getByRole('button', { name: 'Пошук у меню' }));
    await user.type(screen.getByLabelText('Пошук у меню'), 'лимонад');
    expect(screen.getByText('Лимонад домашній')).toBeOnTheScreen();
    expect(screen.queryByText('Круасан з мигдалем')).toBeNull();
    expect(screen.getByRole('radio', { name: 'Усе' })).toBeOnTheScreen();

    await user.clear(screen.getByLabelText('Пошук у меню'));
    await user.type(screen.getByLabelText('Пошук у меню'), 'піца');
    expect(screen.getByText('Нічого не знайдено')).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Очистити пошук' }));
    expect(await screen.findByText('Круасан з мигдалем')).toBeOnTheScreen();

    await user.press(screen.getByRole('button', { name: 'Закрити пошук' }));
    expect(screen.getByRole('header', { name: 'Меню' })).toBeOnTheScreen();
  });

  it('пошук діє в межах вибраної категорії', async () => {
    const user = userEvent.setup();
    await wrap(<MenuScreen {...menuServices(createMockBackend({ delayMs: 0 }))} {...handlers()} />);
    await screen.findByText('Круасан з мигдалем');
    await user.press(screen.getByRole('radio', { name: 'Напої' }));
    await user.press(screen.getByRole('button', { name: 'Пошук у меню' }));
    await user.type(screen.getByLabelText('Пошук у меню'), 'круасан');
    expect(screen.getByText('Нічого не знайдено')).toBeOnTheScreen();
  });

  it('відкриття позиції й «Додати позицію вручну» останнім рядком', async () => {
    const h = handlers();
    const user = userEvent.setup();
    await wrap(<MenuScreen {...menuServices(createMockBackend({ delayMs: 0 }))} {...h} />);
    await user.press(await screen.findByRole('button', { name: /^Кіш зі шпинатом/ }));
    expect(h.onOpenItem).toHaveBeenCalledWith('menu-quiche');
    await user.press(screen.getByRole('button', { name: 'Додати позицію вручну' }));
    expect(h.onAddManual).toHaveBeenCalled();
  });

  it('каса не підключена: порожній стан з двома діями, без фільтрів', async () => {
    const h = handlers();
    const user = userEvent.setup();
    await wrap(<MenuScreen {...menuServices(createMockBackend({ delayMs: 0, pos: 'none' }))} {...h} />);
    expect(await screen.findByRole('header', { name: 'Меню ще порожнє' })).toBeOnTheScreen();
    expect(screen.queryByRole('radio', { name: 'Усе' })).toBeNull();
    await user.press(screen.getByRole('button', { name: 'Підключити касу' }));
    await user.press(screen.getByRole('button', { name: 'Додати позицію вручну' }));
    expect(h.onConnectPos).toHaveBeenCalled();
    expect(h.onAddManual).toHaveBeenCalled();
  });

  it('немає зв’язку — повтор', async () => {
    await wrap(<MenuScreen {...menuServices(createMockBackend({ delayMs: 0, fail: true }))} {...handlers()} />);
    expect(await screen.findByRole('button', { name: 'Спробувати ще раз' })).toBeOnTheScreen();
  });
});

describe('Позиція меню', () => {
  it('з каси: назва й ціна лише для читання, пояснення, мітка «з каси Poster»', async () => {
    await wrap(<MenuItemScreen itemId="menu-croissant" {...menuServices(createMockBackend({ delayMs: 0 }))} onBack={jest.fn()} onSaved={jest.fn()} />);
    expect(await screen.findByText('З каси Poster')).toBeOnTheScreen();
    expect(screen.getByText('Назва, ціна й собівартість змінюються в Poster. Тут — категорія, знижка й алергени.')).toBeOnTheScreen();
    expect(screen.getByLabelText('Назва')).toHaveDisplayValue('Круасан з мигдалем');
    expect(screen.getByLabelText('Назва')).not.toBeEnabled();
    expect(screen.getByLabelText('Ціна, ₴')).toHaveDisplayValue('95');
    expect(screen.getByLabelText('Ціна, ₴')).not.toBeEnabled();
    expect(screen.getByRole('checkbox', { name: 'Глютен' })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Риба' })).not.toBeChecked();
  });

  it('алергени й категорія зберігаються', async () => {
    const backend = createMockBackend({ delayMs: 0 });
    const onSaved = jest.fn();
    const user = userEvent.setup();
    await wrap(<MenuItemScreen itemId="menu-croissant" {...menuServices(backend)} onBack={jest.fn()} onSaved={onSaved} />);
    await user.press(await screen.findByRole('checkbox', { name: 'Горіхи' }));
    await user.press(screen.getByRole('checkbox', { name: 'Соя' }));
    await user.press(screen.getByRole('button', { name: 'Категорія: Випічка' }));
    await user.press(await screen.findByText('Набори'));
    await user.press(screen.getByRole('button', { name: 'Зберегти' }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    const saved = await backend.menu.get('menu-croissant');
    expect(saved.allergens).toEqual(['gluten', 'milk', 'soy']);
    expect(saved.category_id).toBe('cat-sets');
  });

  it('додана вручну: назву й ціну можна змінити, порожня назва — помилка', async () => {
    const backend = createMockBackend({ delayMs: 0 });
    const onSaved = jest.fn();
    const user = userEvent.setup();
    await wrap(<MenuItemScreen itemId="menu-lemonade" {...menuServices(backend)} onBack={jest.fn()} onSaved={onSaved} />);
    const name = await screen.findByLabelText('Назва');
    expect(name).toBeEnabled();
    expect(screen.getByText('Додано вручну')).toBeOnTheScreen();
    await user.clear(name);
    await user.press(screen.getByRole('button', { name: 'Зберегти' }));
    expect(await screen.findByText('Вкажіть назву')).toBeOnTheScreen();
    await user.type(name, 'Лимонад м’ятний');
    await user.clear(screen.getByLabelText('Ціна, ₴'));
    await user.type(screen.getByLabelText('Ціна, ₴'), '70');
    await user.press(screen.getByRole('button', { name: 'Зберегти' }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(await backend.menu.get('menu-lemonade')).toEqual(expect.objectContaining({ name: 'Лимонад м’ятний', base_price_minor: 7000 }));
  });

  it('нова позиція вручну створюється', async () => {
    const backend = createMockBackend({ delayMs: 0 });
    const onSaved = jest.fn();
    const user = userEvent.setup();
    await wrap(<MenuItemScreen itemId="new" {...menuServices(backend)} onBack={jest.fn()} onSaved={onSaved} />);
    expect(await screen.findByRole('header', { name: 'Нова позиція' })).toBeOnTheScreen();
    await user.type(await screen.findByLabelText('Назва'), 'Морс журавлиний');
    await user.type(screen.getByLabelText('Ціна, ₴'), '55');
    await user.press(screen.getByRole('button', { name: 'Категорія: Випічка' }));
    await user.press(await screen.findByText('Напої'));
    await user.press(screen.getByRole('button', { name: 'Зберегти' }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect((await backend.menu.list('cat-drinks')).map((i) => i.name)).toContain('Морс журавлиний');
  });

  it('«Назад»', async () => {
    const onBack = jest.fn();
    const user = userEvent.setup();
    await wrap(<MenuItemScreen itemId="menu-croissant" {...menuServices(createMockBackend({ delayMs: 0 }))} onBack={onBack} onSaved={jest.fn()} />);
    await user.press(await screen.findByRole('button', { name: 'Назад' }));
    expect(onBack).toHaveBeenCalled();
  });

  it('зі змінами «Назад» питає підтвердження; без змін — одразу', async () => {
    const onBack = jest.fn();
    const user = userEvent.setup();
    await wrap(<MenuItemScreen itemId="menu-lemonade" {...menuServices(createMockBackend({ delayMs: 0 }))} onBack={onBack} onSaved={jest.fn()} />);
    await user.press(await screen.findByRole('button', { name: 'Назад' }));
    expect(onBack).toHaveBeenCalledTimes(1);
    await user.type(screen.getByLabelText('Назва'), '!');
    await user.press(screen.getByRole('button', { name: 'Назад' }));
    expect(screen.getByText('Вийти без збереження?')).toBeOnTheScreen();
    expect(onBack).toHaveBeenCalledTimes(1);
    await user.press(screen.getByRole('button', { name: 'Лишитися' }));
    await user.press(screen.getByRole('button', { name: 'Назад' }));
    await user.press(screen.getByRole('button', { name: 'Вийти без збереження' }));
    expect(onBack).toHaveBeenCalledTimes(2);
  });
});

describe('Собівартість і знижка позиції (TC-4.13, TC-12.17)', () => {
  const open = async (itemId: string, service?: MenuService) => {
    const backend = createMockBackend({ delayMs: 0 });
    const onSaved = jest.fn();
    await wrap(<MenuItemScreen itemId={itemId} service={service ?? backend.menu} posService={backend.pos} onBack={jest.fn()} onSaved={onSaved} />);
    return { backend, onSaved, user: userEvent.setup() };
  };

  it('позиція з каси: собівартість лише для читання, знижка редагується, підказка «Порожньо — діє знижка закладу»', async () => {
    await open('menu-croissant');
    const cost = await screen.findByLabelText('Собівартість, ₴');
    expect(cost).toHaveDisplayValue('38');
    expect(cost).not.toBeEnabled();
    expect(screen.getByLabelText('Знижка для цієї страви, %')).toHaveDisplayValue('30');
    expect(screen.getByLabelText('Знижка для цієї страви, %')).toBeEnabled();
    expect(screen.getByText('Порожньо — діє знижка закладу')).toBeOnTheScreen();
  });

  it('позиція з каси: знижку можна змінити, назва й ціна лишаються без змін', async () => {
    const { backend, onSaved, user } = await open('menu-croissant');
    const spy = jest.spyOn(backend.menu, 'update');
    await user.clear(await screen.findByLabelText('Знижка для цієї страви, %'));
    await user.type(screen.getByLabelText('Знижка для цієї страви, %'), '45');
    await user.press(screen.getByRole('button', { name: 'Зберегти' }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    const patch = spy.mock.calls[0][1];
    expect(patch).toMatchObject({ discount_percent: 45 });
    expect(patch).not.toHaveProperty('name');
    expect(patch).not.toHaveProperty('base_price_minor');
    expect(patch).not.toHaveProperty('cost_price_minor');
    expect((await backend.menu.get('menu-croissant')).discount_percent).toBe(45);
  });

  it('порожня знижка зберігається як null (діє знижка закладу)', async () => {
    const { backend, onSaved, user } = await open('menu-croissant');
    await user.clear(await screen.findByLabelText('Знижка для цієї страви, %'));
    await user.press(screen.getByRole('button', { name: 'Зберегти' }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect((await backend.menu.get('menu-croissant')).discount_percent).toBeNull();
  });

  it('додана вручну: собівартість редагується й зберігається в копійках', async () => {
    const { backend, onSaved, user } = await open('menu-lemonade');
    const cost = await screen.findByLabelText('Собівартість, ₴');
    expect(cost).toBeEnabled();
    await user.type(cost, '22,50');
    await user.type(screen.getByLabelText('Знижка для цієї страви, %'), '40');
    await user.press(screen.getByRole('button', { name: 'Зберегти' }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(await backend.menu.get('menu-lemonade')).toMatchObject({ cost_price_minor: 2250, discount_percent: 40 });
  });

  it.each([['9'], ['91'], ['abc']])('знижка «%s» — помилка «Від 10 до 90», не зберігає', async (value) => {
    const { backend, onSaved, user } = await open('menu-lemonade');
    const spy = jest.spyOn(backend.menu, 'update');
    await user.type(await screen.findByLabelText('Знижка для цієї страви, %'), value);
    await user.press(screen.getByRole('button', { name: 'Зберегти' }));
    expect(await screen.findByText('Від 10 до 90')).toBeOnTheScreen();
    expect(spy).not.toHaveBeenCalled();
    expect(onSaved).not.toHaveBeenCalled();
  });

  it('сервер повернув VALIDATION на знижку — текст про дані позиції', async () => {
    const backend = createMockBackend({ delayMs: 0 });
    const service: MenuService = { ...backend.menu, update: () => Promise.reject(new MenuError('VALIDATION')) };
    const { user } = await open('menu-lemonade', service);
    await user.type(await screen.findByLabelText('Знижка для цієї страви, %'), '40');
    await user.press(screen.getByRole('button', { name: 'Зберегти' }));
    expect(await screen.findByText(/Сервер не прийняв дані позиції/)).toBeOnTheScreen();
  });

  it('відповідь без полів собівартості й знижки (не адміністратор) — полів немає', async () => {
    const backend = createMockBackend({ delayMs: 0 });
    const base = await backend.menu.get('menu-lemonade');
    const { cost_price_minor: _c, discount_percent: _d, ...cashierView } = base;
    const service: MenuService = { ...backend.menu, get: () => Promise.resolve(cashierView) };
    await open('menu-lemonade', service);
    await screen.findByLabelText('Назва');
    expect(screen.queryByLabelText('Собівартість, ₴')).toBeNull();
    expect(screen.queryByLabelText('Знижка для цієї страви, %')).toBeNull();
  });
});

describe('помилки сервера (режим api)', () => {
  it('позицію щойно змінив хтось інший — пояснення, а не «немає зв’язку»', async () => {
    const backend = createMockBackend({ delayMs: 0 });
    const service: MenuService = { ...backend.menu, update: () => Promise.reject(new MenuError('VERSION_CONFLICT')) };
    const user = userEvent.setup();
    await wrap(<MenuItemScreen itemId="menu-lemonade" service={service} posService={backend.pos} onBack={jest.fn()} onSaved={jest.fn()} />);
    await user.clear(await screen.findByLabelText('Ціна, ₴'));
    await user.type(screen.getByLabelText('Ціна, ₴'), '70');
    await user.press(screen.getByRole('button', { name: 'Зберегти' }));
    expect(await screen.findByText('Позицію щойно змінив хтось інший. Поверніться до меню й відкрийте її знову.')).toBeOnTheScreen();
  });

  it('сервер не прийняв дані — окремий текст', async () => {
    const backend = createMockBackend({ delayMs: 0 });
    const service: MenuService = { ...backend.menu, create: () => Promise.reject(new MenuError('VALIDATION')) };
    const user = userEvent.setup();
    await wrap(<MenuItemScreen itemId="new" service={service} posService={backend.pos} onBack={jest.fn()} onSaved={jest.fn()} />);
    await user.type(await screen.findByLabelText('Назва'), 'Морс');
    await user.type(screen.getByLabelText('Ціна, ₴'), '50');
    await user.press(screen.getByRole('button', { name: 'Зберегти' }));
    expect(await screen.findByText('Сервер не прийняв дані позиції. Перевірте назву, ціну й категорію.')).toBeOnTheScreen();
  });

  it('немає доступу до меню — «Немає доступу», а не «Немає зв’язку»', async () => {
    const backend = createMockBackend({ delayMs: 0 });
    const service: MenuService = { ...backend.menu, list: () => Promise.reject(new MenuError('FORBIDDEN')) };
    await wrap(<MenuScreen service={service} posService={backend.pos} {...handlers()} />);
    expect(await screen.findByText('Немає доступу')).toBeOnTheScreen();
    expect(screen.queryByText('Немає зв’язку')).toBeNull();
  });

  it('позиції вже немає — «Не знайдено»', async () => {
    const backend = createMockBackend({ delayMs: 0 });
    await wrap(<MenuItemScreen itemId="missing" {...menuServices(backend)} onBack={jest.fn()} onSaved={jest.fn()} />);
    expect(await screen.findByText('Не знайдено')).toBeOnTheScreen();
  });
});

describe('Зауваження Марії (2026-12-10)', () => {
  it('фільтри → банер: відступ 16, як всюди', async () => {
    await wrap(<MenuScreen {...menuServices(createMockBackend({ delayMs: 0 }))} {...handlers()} />);
    expect(await screen.findByTestId('menu-filters')).toHaveStyle({ marginBottom: 16 });
  });

  it('поле «Категорія» в кнопці — без вкладеної кнопки (у вебі «<button> у <button>»)', async () => {
    await wrap(<MenuItemScreen itemId="menu-croissant" {...menuServices(createMockBackend({ delayMs: 0 }))} onBack={jest.fn()} onSaved={jest.fn()} />);
    const category = await screen.findByRole('button', { name: /^Категорія:/ });
    expect(within(category).queryAllByRole('button', { includeHiddenElements: true })).toHaveLength(0);
    expect(within(category).getByTestId('icon-chevron_right', { includeHiddenElements: true })).toBeOnTheScreen();
  });
});
