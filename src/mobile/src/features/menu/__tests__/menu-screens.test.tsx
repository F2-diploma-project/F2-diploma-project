import { render, screen, userEvent, waitFor, within } from '@testing-library/react-native';
import type { ReactElement } from 'react';
import { createMockBackend } from '../../../data/mockStore';
import { ThemeProvider } from '../../../theme';
import { MenuItemScreen } from '../MenuItemScreen';
import { MenuScreen } from '../MenuScreen';

jest.mock('react-native/Libraries/Utilities/useColorScheme', () => ({ __esModule: true, default: () => 'light' }));

const wrap = (ui: ReactElement) => render(<ThemeProvider>{ui}</ThemeProvider>);
const handlers = () => ({ onOpenItem: jest.fn(), onAddManual: jest.fn(), onConnectPos: jest.fn() });

describe('Меню', () => {
  it('позиції з фото, ціною й міткою джерела; банер про касу', async () => {
    await wrap(<MenuScreen service={createMockBackend({ delayMs: 0 }).menu} {...handlers()} />);
    expect(await screen.findByRole('button', { name: 'Круасан з мигдалем, 95 ₴, з каси' })).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Лимонад домашній, 65 ₴, вручну' })).toBeOnTheScreen();
    expect(screen.getByText(/Меню й залишки підтягуються з каси Poster/)).toBeOnTheScreen();
    expect(screen.getByRole('header', { name: 'Меню' })).toBeOnTheScreen();
  });

  it('фільтр за категорією', async () => {
    const user = userEvent.setup();
    await wrap(<MenuScreen service={createMockBackend({ delayMs: 0 }).menu} {...handlers()} />);
    await screen.findByText('Круасан з мигдалем');
    expect(screen.getByRole('radio', { name: 'Усе' })).toBeChecked();
    await user.press(screen.getByRole('radio', { name: 'Напої' }));
    expect(screen.getByRole('radio', { name: 'Напої' })).toBeChecked();
    expect(screen.getByText('Кава фільтр')).toBeOnTheScreen();
    expect(screen.queryByText('Круасан з мигдалем')).toBeNull();
  });

  it('пошук за назвою в шапці, порожній результат і вихід', async () => {
    const user = userEvent.setup();
    await wrap(<MenuScreen service={createMockBackend({ delayMs: 0 }).menu} {...handlers()} />);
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
    await wrap(<MenuScreen service={createMockBackend({ delayMs: 0 }).menu} {...handlers()} />);
    await screen.findByText('Круасан з мигдалем');
    await user.press(screen.getByRole('radio', { name: 'Напої' }));
    await user.press(screen.getByRole('button', { name: 'Пошук у меню' }));
    await user.type(screen.getByLabelText('Пошук у меню'), 'круасан');
    expect(screen.getByText('Нічого не знайдено')).toBeOnTheScreen();
  });

  it('відкриття позиції й «Додати позицію вручну» останнім рядком', async () => {
    const h = handlers();
    const user = userEvent.setup();
    await wrap(<MenuScreen service={createMockBackend({ delayMs: 0 }).menu} {...h} />);
    await user.press(await screen.findByRole('button', { name: /^Кіш зі шпинатом/ }));
    expect(h.onOpenItem).toHaveBeenCalledWith('menu-quiche');
    await user.press(screen.getByRole('button', { name: 'Додати позицію вручну' }));
    expect(h.onAddManual).toHaveBeenCalled();
  });

  it('каса не підключена: порожній стан з двома діями, без фільтрів', async () => {
    const h = handlers();
    const user = userEvent.setup();
    await wrap(<MenuScreen service={createMockBackend({ delayMs: 0, pos: 'none' }).menu} {...h} />);
    expect(await screen.findByRole('header', { name: 'Меню ще порожнє' })).toBeOnTheScreen();
    expect(screen.queryByRole('radio', { name: 'Усе' })).toBeNull();
    await user.press(screen.getByRole('button', { name: 'Підключити касу' }));
    await user.press(screen.getByRole('button', { name: 'Додати позицію вручну' }));
    expect(h.onConnectPos).toHaveBeenCalled();
    expect(h.onAddManual).toHaveBeenCalled();
  });

  it('немає зв’язку — повтор', async () => {
    await wrap(<MenuScreen service={createMockBackend({ delayMs: 0, fail: true }).menu} {...handlers()} />);
    expect(await screen.findByRole('button', { name: 'Спробувати ще раз' })).toBeOnTheScreen();
  });
});

describe('Позиція меню', () => {
  it('з каси: назва й ціна лише для читання, пояснення, мітка «з каси Poster»', async () => {
    await wrap(<MenuItemScreen itemId="menu-croissant" service={createMockBackend({ delayMs: 0 }).menu} onBack={jest.fn()} onSaved={jest.fn()} />);
    expect(await screen.findByText('з каси Poster')).toBeOnTheScreen();
    expect(screen.getByText(/Назва й ціна змінюються в Poster/)).toBeOnTheScreen();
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
    await wrap(<MenuItemScreen itemId="menu-croissant" service={backend.menu} onBack={jest.fn()} onSaved={onSaved} />);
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
    await wrap(<MenuItemScreen itemId="menu-lemonade" service={backend.menu} onBack={jest.fn()} onSaved={onSaved} />);
    const name = await screen.findByLabelText('Назва');
    expect(name).toBeEnabled();
    expect(screen.getByText('додано вручну')).toBeOnTheScreen();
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
    await wrap(<MenuItemScreen itemId="new" service={backend.menu} onBack={jest.fn()} onSaved={onSaved} />);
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
    await wrap(<MenuItemScreen itemId="menu-croissant" service={createMockBackend({ delayMs: 0 }).menu} onBack={onBack} onSaved={jest.fn()} />);
    await user.press(await screen.findByRole('button', { name: 'Назад' }));
    expect(onBack).toHaveBeenCalled();
  });

  it('зі змінами «Назад» питає підтвердження; без змін — одразу', async () => {
    const onBack = jest.fn();
    const user = userEvent.setup();
    await wrap(<MenuItemScreen itemId="menu-lemonade" service={createMockBackend({ delayMs: 0 }).menu} onBack={onBack} onSaved={jest.fn()} />);
    await user.press(await screen.findByRole('button', { name: 'Назад' }));
    expect(onBack).toHaveBeenCalledTimes(1);
    await user.type(screen.getByLabelText('Назва'), '!');
    await user.press(screen.getByRole('button', { name: 'Назад' }));
    expect(screen.getByText('Вийти без збереження?')).toBeOnTheScreen();
    expect(onBack).toHaveBeenCalledTimes(1);
    await user.press(screen.getByRole('button', { name: 'Лишитись' }));
    await user.press(screen.getByRole('button', { name: 'Назад' }));
    await user.press(screen.getByRole('button', { name: 'Вийти' }));
    expect(onBack).toHaveBeenCalledTimes(2);
  });
});

describe('Зауваження Марії (2026-12-10)', () => {
  it('фільтри → банер: відступ 16, як всюди', async () => {
    await wrap(<MenuScreen service={createMockBackend({ delayMs: 0 }).menu} {...handlers()} />);
    expect(await screen.findByTestId('menu-filters')).toHaveStyle({ marginBottom: 16 });
  });

  it('поле «Категорія» в кнопці — без вкладеної кнопки (у вебі «<button> у <button>»)', async () => {
    await wrap(<MenuItemScreen itemId="menu-croissant" service={createMockBackend({ delayMs: 0 }).menu} onBack={jest.fn()} onSaved={jest.fn()} />);
    const category = await screen.findByRole('button', { name: /^Категорія:/ });
    expect(within(category).queryAllByRole('button', { includeHiddenElements: true })).toHaveLength(0);
    expect(within(category).getByTestId('icon-chevron_right', { includeHiddenElements: true })).toBeOnTheScreen();
  });
});
