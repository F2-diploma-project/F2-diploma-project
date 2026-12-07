import { render, screen, userEvent, waitFor } from '@testing-library/react-native';
import { ThemeProvider } from '../../../theme';
import { createMockBackend } from '../../../data/mockStore';
import { DraftLotScreen } from '../DraftLotScreen';

jest.mock('react-native/Libraries/Utilities/useColorScheme', () => ({ __esModule: true, default: () => 'light' }));
const mockPick = jest.fn();
jest.mock('expo-image-picker', () => ({ launchImageLibraryAsync: (...a: unknown[]) => mockPick(...a) }));

const setup = async (lotId = 'lot-syrnyk') => {
  const backend = createMockBackend({ delayMs: 0 });
  const props = { onBack: jest.fn(), onSaved: jest.fn(), onPublished: jest.fn() };
  const user = userEvent.setup();
  await render(<ThemeProvider><DraftLotScreen lotId={lotId} service={backend.lots} {...props} /></ThemeProvider>);
  await screen.findByDisplayValue('Сирник із родзинками');
  return { backend, user, ...props };
};

describe('Чернетка лота', () => {
  it('заповнює поля з чернетки й показує знижку', async () => {
    await setup();
    expect(screen.getByDisplayValue('2')).toBeOnTheScreen();
    expect(screen.getByDisplayValue('21:00')).toBeOnTheScreen();
    expect(screen.getByDisplayValue('40')).toBeOnTheScreen();
    expect(screen.getByText('Звичайна ціна 80 ₴ · знижка 50 %')).toBeOnTheScreen();
    expect(screen.getByRole('checkbox', { name: 'Молоко' })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Горіхи' })).not.toBeChecked();
  });

  it('зміна ціни одразу перераховує знижку', async () => {
    const { user } = await setup();
    await user.clear(screen.getByLabelText('Нова ціна, ₴'));
    await user.type(screen.getByLabelText('Нова ціна, ₴'), '60');
    expect(screen.getByText('Звичайна ціна 80 ₴ · знижка 25 %')).toBeOnTheScreen();
  });

  it('не зберігає з помилками й підказує, що виправити', async () => {
    const { user, backend } = await setup();
    const spy = jest.spyOn(backend.lots, 'update');
    await user.clear(screen.getByLabelText('Назва'));
    await user.clear(screen.getByLabelText('Кількість'));
    await user.type(screen.getByLabelText('Кількість'), '0');
    await user.clear(screen.getByLabelText('Забрати до'));
    await user.type(screen.getByLabelText('Забрати до'), '25:99');
    await user.press(screen.getByRole('button', { name: 'Зберегти чернетку' }));
    expect(screen.getByText('Вкажіть назву лота')).toBeOnTheScreen();
    expect(screen.getByText('Щонайменше 1')).toBeOnTheScreen();
    expect(screen.getByText('Час у форматі 21:00')).toBeOnTheScreen();
    expect(spy).not.toHaveBeenCalled();
  });

  it('зберігає зміни з версією лота', async () => {
    const { user, backend, onSaved } = await setup();
    const spy = jest.spyOn(backend.lots, 'update');
    await user.press(screen.getByRole('checkbox', { name: 'Горіхи' }));
    await user.press(screen.getByRole('button', { name: 'Зберегти чернетку' }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(spy).toHaveBeenCalledWith('lot-syrnyk', expect.objectContaining({ version: 1, allergens: expect.arrayContaining(['nuts', 'milk', 'eggs']) }));
  });

  it('публікує лот', async () => {
    const { user, backend, onPublished } = await setup();
    await user.press(screen.getByRole('button', { name: 'Опублікувати' }));
    await waitFor(() => expect(onPublished).toHaveBeenCalledWith('lot-syrnyk'));
    expect((await backend.lots.get('lot-syrnyk')).status).toBe('active');
  });

  it('конфлікт версій — зрозуміле пояснення', async () => {
    const { user, backend } = await setup();
    await backend.lots.update('lot-syrnyk', { version: 1, quantity: 5 });
    await user.press(screen.getByRole('button', { name: 'Зберегти чернетку' }));
    expect(await screen.findByText(/Лот щойно змінив інший працівник/)).toBeOnTheScreen();
  });

});

describe('Нова чернетка (лот вручну)', () => {
  const setupNew = async () => {
    const backend = createMockBackend({ delayMs: 0 });
    const props = { onBack: jest.fn(), onSaved: jest.fn(), onPublished: jest.fn() };
    const user = userEvent.setup();
    await render(<ThemeProvider><DraftLotScreen lotId="new" service={backend.lots} {...props} /></ThemeProvider>);
    return { backend, user, ...props };
  };
  const fill = async (user: ReturnType<typeof userEvent.setup>) => {
    await user.type(screen.getByLabelText('Назва'), 'Круасан з мигдалем');
    await user.clear(screen.getByLabelText('Кількість'));
    await user.type(screen.getByLabelText('Кількість'), '3');
    await user.type(screen.getByLabelText('Звичайна ціна, ₴'), '95');
    await user.type(screen.getByLabelText('Нова ціна, ₴'), '45');
  };

  beforeEach(() => mockPick.mockReset());

  it('шапка з хрестиком, порожня плитка «Додати фото», час видачі за замовчуванням', async () => {
    const { user, onBack } = await setupNew();
    expect(screen.getByRole('header', { name: 'Нова чернетка' })).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Додати фото, виберіть із галереї телефону' })).toBeOnTheScreen();
    expect(screen.getByDisplayValue('19:00 – 21:00')).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Закрити' }));
    expect(onBack).toHaveBeenCalled();
  });

  it('знижка рахується від звичайної ціни', async () => {
    const { user } = await setupNew();
    await fill(user);
    expect(screen.getByText('Знижка 53 %')).toBeOnTheScreen();
  });

  it('помилки: без назви, кінець раніше за початок — нічого не створюється', async () => {
    const { user, backend } = await setupNew();
    const spy = jest.spyOn(backend.lots, 'create');
    await user.type(screen.getByLabelText('Нова ціна, ₴'), '45');
    await user.clear(screen.getByLabelText('Час видачі'));
    await user.type(screen.getByLabelText('Час видачі'), '21:00 – 19:00');
    await user.press(screen.getByRole('button', { name: 'Зберегти чернетку' }));
    expect(screen.getByText('Вкажіть назву лота')).toBeOnTheScreen();
    expect(screen.getByText('Кінець раніше за початок')).toBeOnTheScreen();
    expect(spy).not.toHaveBeenCalled();
  });

  it('звичайна ціна не може бути меншою за нову', async () => {
    const { user } = await setupNew();
    await user.type(screen.getByLabelText('Назва'), 'Кіш');
    await user.type(screen.getByLabelText('Звичайна ціна, ₴'), '40');
    await user.type(screen.getByLabelText('Нова ціна, ₴'), '45');
    await user.press(screen.getByRole('button', { name: 'Зберегти чернетку' }));
    expect(screen.getByText('Нова ціна має бути нижчою за звичайну')).toBeOnTheScreen();
  });

  it('фото з галереї: HEIC відхиляється з поясненням', async () => {
    mockPick.mockResolvedValue({ canceled: false, assets: [{ uri: 'file:///x.heic', mimeType: 'image/heic', fileSize: 1000 }] });
    const { user } = await setupNew();
    await user.press(screen.getByRole('button', { name: 'Додати фото, виберіть із галереї телефону' }));
    expect(await screen.findByText('Підходять лише фото JPEG або PNG.')).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Змінити фото' })).toBeNull();
  });

  it('фото з галереї: завелике відхиляється', async () => {
    mockPick.mockResolvedValue({ canceled: false, assets: [{ uri: 'file:///x.jpg', mimeType: 'image/jpeg', fileSize: 20_000_000 }] });
    const { user } = await setupNew();
    await user.press(screen.getByRole('button', { name: 'Додати фото, виберіть із галереї телефону' }));
    expect(await screen.findByText('Фото завелике — до 10 МБ. Виберіть інше фото.')).toBeOnTheScreen();
  });

  it('зберігає чернетку з фото, часом видачі й звичайною ціною', async () => {
    mockPick.mockResolvedValue({ canceled: false, assets: [{ uri: 'file:///croissant.jpg', mimeType: 'image/jpeg', fileSize: 1000 }] });
    const { user, backend, onSaved } = await setupNew();
    const spy = jest.spyOn(backend.lots, 'create');
    await user.press(screen.getByRole('button', { name: 'Додати фото, виберіть із галереї телефону' }));
    expect(await screen.findByRole('button', { name: 'Змінити фото' })).toBeOnTheScreen();
    expect(screen.getByText('Чернетка')).toBeOnTheScreen();
    await fill(user);
    await user.press(screen.getByRole('button', { name: 'Зберегти чернетку' }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    const arg = spy.mock.calls[0][0];
    expect(arg).toEqual(expect.objectContaining({ name: 'Круасан з мигдалем', quantity: 3, base_price_minor: 4500, regular_price_minor: 9500, photo: 'file:///croissant.jpg' }));
    expect(new Date(arg.pickup_from!).getHours()).toBe(19);
    expect(new Date(arg.pickup_to).getHours()).toBe(21);
  });

  it('опублікувати одразу', async () => {
    const { user, backend, onPublished } = await setupNew();
    await fill(user);
    await user.press(screen.getByRole('button', { name: 'Опублікувати' }));
    await waitFor(() => expect(onPublished).toHaveBeenCalled());
    const [id] = onPublished.mock.calls[0];
    expect((await backend.lots.get(id)).status).toBe('active');
  });
});
