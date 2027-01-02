import { render, screen, userEvent, waitFor } from '@testing-library/react-native';
import type { ReactElement } from 'react';
import { MenuError } from '../../../data/menu';
import { createMockBackend } from '../../../data/mockStore';
import { ThemeProvider } from '../../../theme';
import { CategoriesScreen, itemsLabel } from '../CategoriesScreen';
import { CategoryScreen } from '../CategoryScreen';
import { MenuItemScreen } from '../MenuItemScreen';
import { MenuScreen } from '../MenuScreen';

jest.mock('react-native/Libraries/Utilities/useColorScheme', () => ({ __esModule: true, default: () => 'light' }));

const wrap = (ui: ReactElement) => render(<ThemeProvider>{ui}</ThemeProvider>);
const backend = () => createMockBackend({ delayMs: 0 });
const DELETE_FAILED = 'Не вдалося видалити. Перевірте звʼязок і спробуйте ще раз.';

/** Тексти — з таблиці Figma «Тексти · категорії меню й видалення» (погоджено Марією 2027-01-02), кадри 50–58a. */
describe('Меню → «Керувати категоріями» (кадр 50)', () => {
  it('кнопка в кінці списку після «Додати позицію вручну»', async () => {
    const onManageCategories = jest.fn();
    const user = userEvent.setup();
    const b = backend();
    await wrap(<MenuScreen service={b.menu} posService={b.pos} onOpenItem={jest.fn()} onAddManual={jest.fn()} onConnectPos={jest.fn()} onManageCategories={onManageCategories} />);
    await user.press(await screen.findByRole('button', { name: 'Керувати категоріями' }));
    expect(onManageCategories).toHaveBeenCalled();
  });

  it('після видалення позиції — сповіщення «Позицію видалено.»', async () => {
    const b = backend();
    await wrap(<MenuScreen service={b.menu} posService={b.pos} onOpenItem={jest.fn()} onAddManual={jest.fn()} onConnectPos={jest.fn()} notice="Позицію видалено." />);
    expect(await screen.findByText('Позицію видалено.')).toBeOnTheScreen();
  });
});

describe('Категорії меню (кадр 51)', () => {
  it('картки з кількістю позицій, порожня — «Порожня»; відкриття й «Додати категорію»', async () => {
    const b = backend();
    await b.menu.createCategory('Сезонне');
    const onOpen = jest.fn();
    const onAdd = jest.fn();
    const user = userEvent.setup();
    await wrap(<CategoriesScreen service={b.menu} onBack={jest.fn()} onOpen={onOpen} onAdd={onAdd} />);
    expect(screen.getByRole('header', { name: 'Категорії меню' })).toBeOnTheScreen();
    expect(await screen.findByRole('button', { name: 'Сезонне, Порожня' })).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: /^Випічка, \d+ позиц/ })).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Сезонне, Порожня' }));
    expect(onOpen).toHaveBeenCalledWith(expect.stringMatching(/^category-new-/));
    await user.press(screen.getByRole('button', { name: 'Додати категорію' }));
    expect(onAdd).toHaveBeenCalled();
  });

  it('форми множини: 1 позиція, 2 позиції, 5 позицій', () => {
    expect([0, 1, 2, 5, 11, 21, 22].map(itemsLabel)).toEqual(['Порожня', '1 позиція', '2 позиції', '5 позицій', '11 позицій', '21 позиція', '22 позиції']);
  });

  it('сповіщення після видалення й повтор після збою', async () => {
    const b = createMockBackend({ delayMs: 0, fail: true });
    await wrap(<CategoriesScreen service={b.menu} onBack={jest.fn()} onOpen={jest.fn()} onAdd={jest.fn()} notice="Категорію видалено." />);
    expect(screen.getByText('Категорію видалено.')).toBeOnTheScreen();
    expect(await screen.findByRole('button', { name: 'Спробувати ще раз' })).toBeOnTheScreen();
  });
});

describe('Нова категорія (кадри 52, 52a)', () => {
  it('порожня назва й повтор — помилки з таблиці; нова зберігається', async () => {
    const b = backend();
    const onSaved = jest.fn();
    const user = userEvent.setup();
    await wrap(<CategoryScreen categoryId="new" service={b.menu} onClose={jest.fn()} onSaved={onSaved} onDeleted={jest.fn()} />);
    expect(screen.getByRole('header', { name: 'Нова категорія' })).toBeOnTheScreen();
    expect(screen.getByPlaceholderText('Наприклад, Напої')).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Видалити категорію' })).toBeNull();
    await user.press(screen.getByRole('button', { name: 'Зберегти' }));
    expect(screen.getByText('Вкажіть назву категорії.')).toBeOnTheScreen();
    await user.type(screen.getByLabelText('Назва'), 'Напої');
    await user.press(screen.getByRole('button', { name: 'Зберегти' }));
    expect(await screen.findByText('Така категорія вже є. Вкажіть іншу назву.')).toBeOnTheScreen();
    expect(onSaved).not.toHaveBeenCalled();
    await user.clear(screen.getByLabelText('Назва'));
    await user.type(screen.getByLabelText('Назва'), 'Сезонне');
    await user.press(screen.getByRole('button', { name: 'Зберегти' }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect((await b.menu.categories()).map((c) => c.name)).toContain('Сезонне');
  });
});

describe('Категорія: перейменування й видалення (кадри 53–55)', () => {
  it('перейменовує', async () => {
    const b = backend();
    const [bakery] = await b.menu.categories();
    const onSaved = jest.fn();
    const user = userEvent.setup();
    await wrap(<CategoryScreen categoryId={bakery.id} service={b.menu} onClose={jest.fn()} onSaved={onSaved} onDeleted={jest.fn()} />);
    expect(await screen.findByDisplayValue('Випічка')).toBeOnTheScreen();
    expect(screen.getByRole('header', { name: 'Категорія' })).toBeOnTheScreen();
    await user.clear(screen.getByLabelText('Назва'));
    await user.type(screen.getByLabelText('Назва'), 'Хліб і випічка');
    await user.press(screen.getByRole('button', { name: 'Зберегти' }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect((await b.menu.categories())[0].name).toBe('Хліб і випічка');
  });

  it('порожня: питає й видаляє', async () => {
    const b = backend();
    const season = await b.menu.createCategory('Сезонне');
    const onDeleted = jest.fn();
    const user = userEvent.setup();
    await wrap(<CategoryScreen categoryId={season.id} service={b.menu} onClose={jest.fn()} onSaved={jest.fn()} onDeleted={onDeleted} />);
    await user.press(await screen.findByRole('button', { name: 'Видалити категорію' }));
    expect(screen.getByRole('header', { name: 'Видалити категорію?' })).toBeOnTheScreen();
    expect(screen.getByText(/Категорія «Сезонне» зникне з меню\./)).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Видалити' }));
    await waitFor(() => expect(onDeleted).toHaveBeenCalled());
    expect((await b.menu.categories()).map((c) => c.id)).not.toContain(season.id);
  });

  it('з позиціями: пояснення з одною кнопкою «Зрозуміло», без видалення', async () => {
    const b = backend();
    const [bakery] = await b.menu.categories();
    const count = (await b.menu.list(bakery.id)).length;
    const remove = jest.spyOn(b.menu, 'deleteCategory');
    const user = userEvent.setup();
    await wrap(<CategoryScreen categoryId={bakery.id} service={b.menu} onClose={jest.fn()} onSaved={jest.fn()} onDeleted={jest.fn()} />);
    await user.press(await screen.findByRole('button', { name: 'Видалити категорію' }));
    expect(screen.getByRole('header', { name: 'Категорію не можна видалити' })).toBeOnTheScreen();
    expect(screen.getByText(new RegExp(`У категорії «Випічка» ${String(count)} позиц`))).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Скасувати' })).toBeNull();
    await user.press(screen.getByRole('button', { name: 'Зрозуміло' }));
    await waitFor(() => expect(screen.queryByRole('header', { name: 'Категорію не можна видалити' })).toBeNull());
    expect(remove).not.toHaveBeenCalled();
  });

  it('сервер відповів CATEGORY_NOT_EMPTY (позицію щойно додали) — те саме пояснення', async () => {
    const b = backend();
    const season = await b.menu.createCategory('Сезонне');
    jest.spyOn(b.menu, 'deleteCategory').mockRejectedValue(new MenuError('CATEGORY_NOT_EMPTY'));
    const user = userEvent.setup();
    await wrap(<CategoryScreen categoryId={season.id} service={b.menu} onClose={jest.fn()} onSaved={jest.fn()} onDeleted={jest.fn()} />);
    await user.press(await screen.findByRole('button', { name: 'Видалити категорію' }));
    await user.press(screen.getByRole('button', { name: 'Видалити' }));
    expect(await screen.findByRole('header', { name: 'Категорію не можна видалити' })).toBeOnTheScreen();
  });

  it('немає звʼязку — текст помилки видалення', async () => {
    const b = backend();
    const season = await b.menu.createCategory('Сезонне');
    jest.spyOn(b.menu, 'deleteCategory').mockRejectedValue(new MenuError('NETWORK'));
    const user = userEvent.setup();
    await wrap(<CategoryScreen categoryId={season.id} service={b.menu} onClose={jest.fn()} onSaved={jest.fn()} onDeleted={jest.fn()} />);
    await user.press(await screen.findByRole('button', { name: 'Видалити категорію' }));
    await user.press(screen.getByRole('button', { name: 'Видалити' }));
    expect(await screen.findByText(DELETE_FAILED)).toBeOnTheScreen();
  });
});

describe('Видалення позиції меню (кадри 56, 56a, 57)', () => {
  it('додана вручну: «Видалити позицію» питає й видаляє', async () => {
    const b = backend();
    const manual = (await b.menu.list()).find((i) => i.source === 'manual');
    if (!manual) throw new Error('fixture');
    const onDeleted = jest.fn();
    const user = userEvent.setup();
    await wrap(<MenuItemScreen itemId={manual.id} service={b.menu} posService={b.pos} onBack={jest.fn()} onSaved={jest.fn()} onDeleted={onDeleted} />);
    await user.press(await screen.findByRole('button', { name: 'Видалити позицію' }));
    expect(screen.getByRole('header', { name: 'Видалити позицію з меню?' })).toBeOnTheScreen();
    expect(screen.getByText(`${manual.name} зникне з меню, відновити позицію не вийде. Опубліковані лоти з нею залишаться до кінця видачі.`)).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Видалити' }));
    await waitFor(() => expect(onDeleted).toHaveBeenCalled());
    expect((await b.menu.list()).map((i) => i.id)).not.toContain(manual.id);
  });

  it('збій видалення — текст помилки, екран лишається', async () => {
    const b = backend();
    const manual = (await b.menu.list()).find((i) => i.source === 'manual');
    if (!manual) throw new Error('fixture');
    jest.spyOn(b.menu, 'remove').mockRejectedValue(new MenuError('NETWORK'));
    const onDeleted = jest.fn();
    const user = userEvent.setup();
    await wrap(<MenuItemScreen itemId={manual.id} service={b.menu} posService={b.pos} onBack={jest.fn()} onSaved={jest.fn()} onDeleted={onDeleted} />);
    await user.press(await screen.findByRole('button', { name: 'Видалити позицію' }));
    await user.press(screen.getByRole('button', { name: 'Видалити' }));
    expect(await screen.findByText(DELETE_FAILED)).toBeOnTheScreen();
    expect(onDeleted).not.toHaveBeenCalled();
  });

  it('з каси: кнопки видалення немає, банер про Poster', async () => {
    const b = backend();
    await wrap(<MenuItemScreen itemId="menu-croissant" service={b.menu} posService={b.pos} onBack={jest.fn()} onSaved={jest.fn()} onDeleted={jest.fn()} />);
    expect(await screen.findByText('Назва, ціна, собівартість і видалення — у Poster. Тут — категорія, знижка й алергени.')).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Видалити позицію' })).toBeNull();
  });

  it('нова позиція — без кнопки видалення', async () => {
    const b = backend();
    await wrap(<MenuItemScreen itemId="new" service={b.menu} posService={b.pos} onBack={jest.fn()} onSaved={jest.fn()} onDeleted={jest.fn()} />);
    expect(await screen.findByRole('header', { name: 'Нова позиція' })).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Видалити позицію' })).toBeNull();
  });
});
