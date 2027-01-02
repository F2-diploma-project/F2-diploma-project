import { render, screen, userEvent, waitFor } from '@testing-library/react-native';
import { ThemeProvider } from '../../../theme';
import { createMockBackend } from '../../../data/mockStore';
import { LotError, type StaffLot } from '../../../data/types';
import { DraftLotScreen } from '../DraftLotScreen';

jest.mock('react-native/Libraries/Utilities/useColorScheme', () => ({ __esModule: true, default: () => 'light' }));
const mockPick = jest.fn();
jest.mock('expo-image-picker', () => ({ launchImageLibraryAsync: (...a: unknown[]) => mockPick(...a) }));

const setup = async (lotId = 'lot-syrnyk', opts: { admin?: boolean; lot?: Partial<StaffLot> } = {}) => {
  const backend = createMockBackend({ delayMs: 0 });
  if (opts.lot) {
    const real = await backend.lots.get(lotId);
    jest.spyOn(backend.lots, 'get').mockResolvedValue({ ...real, ...opts.lot });
  }
  const props = { onBack: jest.fn(), onSaved: jest.fn(), onPublished: jest.fn() };
  const user = userEvent.setup();
  await render(<ThemeProvider><DraftLotScreen lotId={lotId} service={backend.lots} admin={opts.admin} {...props} /></ThemeProvider>);
  await screen.findByDisplayValue('Сирник із родзинками');
  return { backend, user, ...props };
};

describe('Чернетка лота', () => {
  it('заповнює поля з чернетки й показує знижку', async () => {
    await setup();
    expect(screen.getByDisplayValue('2')).toBeOnTheScreen();
    expect(screen.getByDisplayValue('21:00')).toBeOnTheScreen();
    expect(screen.getByDisplayValue('40')).toBeOnTheScreen();
    expect(screen.getByText('Звичайна ціна 80,00 ₴ · знижка 50 %')).toBeOnTheScreen();
    expect(screen.getByRole('checkbox', { name: 'Молоко' })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Горіхи' })).not.toBeChecked();
  });

  it('зміна ціни одразу перераховує знижку', async () => {
    const { user } = await setup();
    await user.clear(screen.getByLabelText('Нова ціна, ₴'));
    await user.type(screen.getByLabelText('Нова ціна, ₴'), '60');
    expect(screen.getByText('Звичайна ціна 80,00 ₴ · знижка 25 %')).toBeOnTheScreen();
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

  it('чернетка з фото: нова ціна не вища за звичайну — помилка під полем, не публікується (П1)', async () => {
    const { user, backend, onPublished } = await setup();
    const spy = jest.spyOn(backend.lots, 'publish');
    await user.clear(screen.getByLabelText('Нова ціна, ₴'));
    await user.type(screen.getByLabelText('Нова ціна, ₴'), '90');
    await user.press(screen.getByRole('button', { name: 'Опублікувати' }));
    expect(screen.getByText('Нова ціна має бути нижчою за звичайну')).toBeOnTheScreen();
    expect(spy).not.toHaveBeenCalled();
    expect(onPublished).not.toHaveBeenCalled();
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

  it.each([
    ['VALIDATION' as const, 'Не вдалося зберегти лот. Перевірте ціну, кількість і час видачі.'],
    ['FORBIDDEN' as const, 'Немає доступу до цієї дії. Увійдіть під іншим обліковим записом.'],
  ])('%s — пояснення без «перевірте звʼязок»', async (code, text) => {
    const { user, backend } = await setup();
    jest.spyOn(backend.lots, 'update').mockRejectedValueOnce(new LotError(code));
    await user.press(screen.getByRole('button', { name: 'Зберегти чернетку' }));
    expect(await screen.findByText(text)).toBeOnTheScreen();
    expect(screen.queryByText(/Перевірте звʼязок/)).toBeNull();
  });

});

describe('Нижче собівартості (TC-12.12, TC-12.13)', () => {
  const BELOW = { below_cost: true, price_floor_minor: 7000 };

  it('опублікований лот: заголовок «Лот», «Залишок», «Ціна, ₴», лише «Зберегти»', async () => {
    const backend = createMockBackend({ delayMs: 0 });
    await backend.lots.publish('lot-syrnyk');
    const onSaved = jest.fn();
    const user = userEvent.setup();
    await render(<ThemeProvider><DraftLotScreen lotId="lot-syrnyk" service={backend.lots} onBack={jest.fn()} onSaved={onSaved} onPublished={jest.fn()} /></ThemeProvider>);
    await screen.findByDisplayValue('Сирник із родзинками');
    expect(screen.getByText('Лот')).toBeOnTheScreen();
    expect(screen.queryByText('Чернетка лота')).toBeNull();
    expect(screen.getByText('Опубліковано')).toBeOnTheScreen();
    expect(screen.getByLabelText('Залишок')).toBeOnTheScreen();
    expect(screen.getByLabelText('Забрати до')).toBeOnTheScreen();
    expect(screen.getByLabelText('Ціна, ₴')).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Опублікувати' })).toBeNull();
    const update = jest.spyOn(backend.lots, 'update');
    await user.clear(screen.getByLabelText('Залишок'));
    await user.type(screen.getByLabelText('Залишок'), '1');
    await user.press(screen.getByRole('button', { name: 'Зберегти' }));
    await waitFor(() => expect(update).toHaveBeenCalledWith('lot-syrnyk', expect.objectContaining({ quantity: 1 })));
    expect(onSaved).toHaveBeenCalledWith('active');
  });

  it('адміністратор: ціна нижче порога — підказка із сумою «70,00 ₴»', async () => {
    const { user } = await setup('lot-syrnyk', { admin: true, lot: BELOW });
    await user.clear(screen.getByLabelText('Нова ціна, ₴'));
    await user.type(screen.getByLabelText('Нова ціна, ₴'), '50');
    expect(screen.getByText('Нижче собівартості (70,00 ₴).')).toBeOnTheScreen();
  });

  it('адміністратор: підказка оновлюється наживо й зникає, коли ціна не нижча за поріг', async () => {
    const { user } = await setup('lot-syrnyk', { admin: true, lot: BELOW });
    await user.clear(screen.getByLabelText('Нова ціна, ₴'));
    await user.type(screen.getByLabelText('Нова ціна, ₴'), '80');
    expect(screen.queryByText(/Нижче собівартості/)).toBeNull();
    await user.clear(screen.getByLabelText('Нова ціна, ₴'));
    await user.type(screen.getByLabelText('Нова ціна, ₴'), '69,99');
    expect(screen.getByText('Нижче собівартості (70,00 ₴).')).toBeOnTheScreen();
    await user.clear(screen.getByLabelText('Нова ціна, ₴'));
    await user.type(screen.getByLabelText('Нова ціна, ₴'), '70');
    expect(screen.queryByText(/Нижче собівартості/)).toBeNull();
  });

  it('адміністратор: без порога (немає собівартості) підказки немає', async () => {
    await setup('lot-syrnyk', { admin: true, lot: { below_cost: false, price_floor_minor: null } });
    expect(screen.queryByText(/Нижче собівартості/)).toBeNull();
  });

  it('касир: лише текст «Нижче собівартості.» без суми', async () => {
    await setup('lot-syrnyk', { lot: { below_cost: true } });
    expect(screen.getByText('Нижче собівартості.')).toBeOnTheScreen();
    expect(screen.queryByText(/70,00/)).toBeNull();
    expect(screen.queryByText(/₴\)/)).toBeNull();
  });

  it('касир: below_cost=false — підказки немає', async () => {
    await setup('lot-syrnyk', { lot: { below_cost: false } });
    expect(screen.queryByText(/Нижче собівартості/)).toBeNull();
  });

  it('ціна нижче порога не блокує збереження (TC-12.11)', async () => {
    const { user, backend, onSaved } = await setup('lot-syrnyk', { admin: true, lot: BELOW });
    const spy = jest.spyOn(backend.lots, 'update');
    await user.clear(screen.getByLabelText('Нова ціна, ₴'));
    await user.type(screen.getByLabelText('Нова ціна, ₴'), '50');
    await user.press(screen.getByRole('button', { name: 'Зберегти чернетку' }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(spy).toHaveBeenCalledWith('lot-syrnyk', expect.objectContaining({ base_price_minor: 5000 }));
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

  it('хрестик порожньої форми закриває одразу, із введеним — питає підтвердження', async () => {
    const { user, onBack } = await setupNew();
    await user.press(screen.getByRole('button', { name: 'Закрити' }));
    expect(onBack).toHaveBeenCalledTimes(1);
    await user.type(screen.getByLabelText('Назва'), 'Круасан');
    await user.press(screen.getByRole('button', { name: 'Закрити' }));
    expect(screen.getByText('Вийти без збереження?')).toBeOnTheScreen();
    expect(onBack).toHaveBeenCalledTimes(1);
    await user.press(screen.getByRole('button', { name: 'Вийти без збереження' }));
    expect(onBack).toHaveBeenCalledTimes(2);
  });

  it('шапка з хрестиком, порожня плитка «Додати фото», час видачі за замовчуванням', async () => {
    const { user, onBack } = await setupNew();
    expect(screen.getByRole('header', { name: 'Нова чернетка' })).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Додати фото, виберіть із галереї телефону' })).toBeOnTheScreen();
    expect(screen.getByDisplayValue('19:00–21:00')).toBeOnTheScreen();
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
    expect(screen.getByText('Кінець видачі має бути пізніше за початок.')).toBeOnTheScreen();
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

  it('фото з галереї: завелике відхиляється — межа 5 МБ, як на сервері', async () => {
    mockPick.mockResolvedValue({ canceled: false, assets: [{ uri: 'file:///x.jpg', mimeType: 'image/jpeg', fileSize: 6_000_000 }] });
    const { user } = await setupNew();
    await user.press(screen.getByRole('button', { name: 'Додати фото, виберіть із галереї телефону' }));
    expect(await screen.findByText('Фото завелике — до 5 МБ. Виберіть інше фото.')).toBeOnTheScreen();
  });

  it('зберігає чернетку з фото, часом видачі й звичайною ціною', async () => {
    mockPick.mockResolvedValue({ canceled: false, assets: [{ uri: 'file:///croissant.jpg', mimeType: 'image/jpeg', fileSize: 1000 }] });
    const { user, backend, onSaved } = await setupNew();
    const spy = jest.spyOn(backend.lots, 'create');
    const upload = jest.spyOn(backend.lots, 'uploadPhoto');
    await user.press(screen.getByRole('button', { name: 'Додати фото, виберіть із галереї телефону' }));
    expect(await screen.findByRole('button', { name: 'Змінити фото' })).toBeOnTheScreen();
    expect(screen.getByText('Чернетка')).toBeOnTheScreen();
    await fill(user);
    await user.press(screen.getByRole('button', { name: 'Зберегти чернетку' }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    const arg = spy.mock.calls[0][0];
    expect(arg).toEqual(expect.objectContaining({ name: 'Круасан з мигдалем', quantity: 3, base_price_minor: 4500, regular_price_minor: 9500 }));
    expect(new Date(arg.pickup_from!).getHours()).toBe(19);
    expect(new Date(arg.pickup_to).getHours()).toBe(21);
    // Фото — окремим запитом на сервер, з типом файлу з галереї (аудит В1).
    const created = await spy.mock.results[0].value;
    expect(upload).toHaveBeenCalledWith(created.id, { uri: 'file:///croissant.jpg', mimeType: 'image/jpeg' });
    expect((await backend.lots.get(created.id)).photo).toBe('file:///croissant.jpg');
  });

  it('сервер не прийняв фото — лот уже є, пояснення, повтор не створює другий лот', async () => {
    mockPick.mockResolvedValue({ canceled: false, assets: [{ uri: 'file:///big.jpg', mimeType: 'image/jpeg', fileSize: 4_000_000 }] });
    const { user, backend, onSaved } = await setupNew();
    const create = jest.spyOn(backend.lots, 'create');
    jest.spyOn(backend.lots, 'uploadPhoto').mockRejectedValueOnce(new LotError('IMAGE_TOO_LARGE'));
    await user.press(screen.getByRole('button', { name: 'Додати фото, виберіть із галереї телефону' }));
    await fill(user);
    await user.press(screen.getByRole('button', { name: 'Зберегти чернетку' }));
    expect(await screen.findByText('Фото завелике — до 5 МБ. Виберіть інше фото.')).toBeOnTheScreen();
    expect(onSaved).not.toHaveBeenCalled();
    await user.press(screen.getByRole('button', { name: 'Зберегти чернетку' }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(create).toHaveBeenCalledTimes(1);
  });

  it('повтор після невдалої публікації оновлює вже створений лот, а не створює другий', async () => {
    const { user, backend, onPublished } = await setupNew();
    const create = jest.spyOn(backend.lots, 'create');
    const update = jest.spyOn(backend.lots, 'update');
    jest.spyOn(backend.lots, 'publish').mockRejectedValueOnce(new Error('offline'));
    await fill(user);
    await user.press(screen.getByRole('button', { name: 'Опублікувати' }));
    await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
    const created = await create.mock.results[0].value;
    expect(onPublished).not.toHaveBeenCalled();
    await user.clear(screen.getByLabelText('Нова ціна, ₴'));
    await user.type(screen.getByLabelText('Нова ціна, ₴'), '40');
    await user.press(screen.getByRole('button', { name: 'Опублікувати' }));
    await waitFor(() => expect(onPublished).toHaveBeenCalledWith(created.id));
    expect(create).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenCalledWith(created.id, expect.objectContaining({ base_price_minor: 4000 }));
    expect((await backend.lots.get(created.id)).base_price_minor).toBe(4000);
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

describe('Чернетка лота — вихід', () => {
  it('у завантаженні є «Назад»', async () => {
    const backend = createMockBackend({ delayMs: 50 });
    const onBack = jest.fn();
    const user = userEvent.setup();
    await render(<ThemeProvider><DraftLotScreen lotId="lot-syrnyk" service={backend.lots} onBack={onBack} onSaved={jest.fn()} onPublished={jest.fn()} /></ThemeProvider>);
    await user.press(screen.getByRole('button', { name: 'Назад' }));
    expect(onBack).toHaveBeenCalledTimes(1);
    await screen.findByDisplayValue('Сирник із родзинками');
  });

  it('у помилці є «Назад» і «Спробувати ще раз», що перезавантажує лот', async () => {
    const backend = createMockBackend({ delayMs: 0 });
    const get = jest.spyOn(backend.lots, 'get').mockRejectedValueOnce(new Error('offline'));
    const onBack = jest.fn();
    const user = userEvent.setup();
    await render(<ThemeProvider><DraftLotScreen lotId="lot-syrnyk" service={backend.lots} onBack={onBack} onSaved={jest.fn()} onPublished={jest.fn()} /></ThemeProvider>);
    expect(await screen.findByText('Не вдалося відкрити лот. Спробуйте ще раз.')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Назад' })).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Спробувати ще раз' }));
    expect(await screen.findByDisplayValue('Сирник із родзинками')).toBeOnTheScreen();
    expect(get).toHaveBeenCalledTimes(2);
  });

  it('без змін «Назад» виходить одразу', async () => {
    const { user, onBack } = await setup();
    await user.press(screen.getByRole('button', { name: 'Назад' }));
    expect(onBack).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('Вийти без збереження?')).toBeNull();
  });

  it('зі змінами «Назад» питає підтвердження', async () => {
    const { user, onBack } = await setup();
    await user.clear(screen.getByLabelText('Назва'));
    await user.type(screen.getByLabelText('Назва'), 'Інша назва');
    await user.press(screen.getByRole('button', { name: 'Назад' }));
    expect(screen.getByText('Вийти без збереження?')).toBeOnTheScreen();
    expect(onBack).not.toHaveBeenCalled();
    await user.press(screen.getByRole('button', { name: 'Лишитися' }));
    await waitFor(() => expect(screen.queryByText('Вийти без збереження?')).toBeNull());
    expect(screen.getByDisplayValue('Інша назва')).toBeOnTheScreen();
    expect(onBack).not.toHaveBeenCalled();
    await user.press(screen.getByRole('button', { name: 'Назад' }));
    await user.press(screen.getByRole('button', { name: 'Вийти без збереження' }));
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it('повернення правки до початкового значення — це вже не зміни', async () => {
    const { user, onBack } = await setup();
    await user.type(screen.getByLabelText('Назва'), 'x');
    await user.press(screen.getByRole('checkbox', { name: 'Горіхи' }));
    await user.press(screen.getByRole('checkbox', { name: 'Горіхи' }));
    await user.clear(screen.getByLabelText('Назва'));
    await user.type(screen.getByLabelText('Назва'), 'Сирник із родзинками');
    await user.press(screen.getByRole('button', { name: 'Назад' }));
    expect(onBack).toHaveBeenCalledTimes(1);
  });
});


describe('Знижка до закриття на екрані лота (TC-3.3)', () => {
  const at21 = new Date();
  at21.setHours(21, 0, 0, 0);

  it('без полів знижки (заглушка, сюрприз) перемикача немає', async () => {
    await setup();
    expect(screen.queryByRole('switch', { name: 'Знижувати до закриття' })).toBeNull();
  });

  it('показує наступну ціну й одразу зберігає перемикач', async () => {
    const { backend, user } = await setup('lot-syrnyk', {
      lot: { closing_discount: true, closing_discount_percent: null, next_price_minor: 5000, next_price_at: at21.toISOString() },
    });
    const update = jest.spyOn(backend.lots, 'update').mockImplementation(async (_id, patch) => ({
      ...(await backend.lots.get('lot-syrnyk')),
      version: patch.version + 1,
      closing_discount: patch.closing_discount,
      next_price_minor: null,
      next_price_at: null,
    }));
    const toggle = screen.getByRole('switch', { name: 'Знижувати до закриття' });
    expect(toggle).toBeChecked();
    expect(screen.getByText(/^О 21:00 ціна стане 50,00\s₴$/)).toBeOnTheScreen();

    await user.press(toggle);

    await waitFor(() => expect(update).toHaveBeenCalledWith('lot-syrnyk', { version: 1, closing_discount: false }));
    expect(screen.getByRole('switch', { name: 'Знижувати до закриття' })).not.toBeChecked();
    expect(screen.queryByText(/^О 21:00 ціна стане/)).toBeNull();
  });
});

/** Кадри 58, 58a: «Видалити чернетку» (тексти з таблиці Figma, погоджено Марією 2027-01-02). */
describe('Видалення чернетки', () => {
  it('питає й видаляє чернетку', async () => {
    const onDeleted = jest.fn();
    const backend = createMockBackend({ delayMs: 0 });
    const user = userEvent.setup();
    await render(<ThemeProvider><DraftLotScreen lotId="lot-syrnyk" service={backend.lots} onBack={jest.fn()} onSaved={jest.fn()} onPublished={jest.fn()} onDeleted={onDeleted} /></ThemeProvider>);
    await user.press(await screen.findByRole('button', { name: 'Видалити чернетку' }));
    expect(screen.getByRole('header', { name: 'Видалити чернетку?' })).toBeOnTheScreen();
    expect(screen.getByText(/Чернетка «Сирник із родзинками» зникне, відновити її не вийде\./)).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Видалити' }));
    await waitFor(() => expect(onDeleted).toHaveBeenCalled());
    expect((await backend.lots.list('draft')).map((l) => l.id)).not.toContain('lot-syrnyk');
  });

  it('збій — текст помилки видалення', async () => {
    const backend = createMockBackend({ delayMs: 0 });
    jest.spyOn(backend.lots, 'remove').mockRejectedValue(new LotError('NETWORK'));
    const onDeleted = jest.fn();
    const user = userEvent.setup();
    await render(<ThemeProvider><DraftLotScreen lotId="lot-syrnyk" service={backend.lots} onBack={jest.fn()} onSaved={jest.fn()} onPublished={jest.fn()} onDeleted={onDeleted} /></ThemeProvider>);
    await user.press(await screen.findByRole('button', { name: 'Видалити чернетку' }));
    await user.press(screen.getByRole('button', { name: 'Видалити' }));
    expect(await screen.findByText('Не вдалося видалити. Перевірте звʼязок і спробуйте ще раз.')).toBeOnTheScreen();
    expect(onDeleted).not.toHaveBeenCalled();
  });

  it('опублікований лот — кнопки немає', async () => {
    await setup('lot-syrnyk', { lot: { status: 'active' } });
    expect(screen.queryByRole('button', { name: 'Видалити чернетку' })).toBeNull();
  });
});
