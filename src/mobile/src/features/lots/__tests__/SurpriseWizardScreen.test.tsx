import { render, screen, userEvent, waitFor } from '@testing-library/react-native';
import { formatMoney } from '../../../data/format';
import { createMockBackend } from '../../../data/mockStore';
import { LotError, type LotsService } from '../../../data/types';
import { ThemeProvider } from '../../../theme';
import { SurpriseWizardScreen } from '../SurpriseWizardScreen';

jest.mock('react-native/Libraries/Utilities/useColorScheme', () => ({ __esModule: true, default: () => 'light' }));
const mockPick = jest.fn((_options?: object) => Promise.resolve<{ canceled: boolean; assets: { uri: string; mimeType: string; fileSize: number }[] | null }>({ canceled: true, assets: null }));
jest.mock('expo-image-picker', () => ({ launchImageLibraryAsync: (o: object) => mockPick(o) }));

function setup(lots?: (base: LotsService) => LotsService) {
  const backend = createMockBackend({ delayMs: 0 });
  const service = lots ? lots(backend.lots) : backend.lots;
  const onSaved = jest.fn();
  const onClose = jest.fn();
  const user = userEvent.setup();
  return { backend, service, onSaved, onClose, user, show: () => render(<ThemeProvider><SurpriseWizardScreen lots={service} menu={backend.menu} onClose={onClose} onSaved={onSaved} /></ThemeProvider>) };
}

async function fillStepOne(user: ReturnType<typeof userEvent.setup>) {
  await user.type(screen.getByLabelText('Категорія'), 'Випічка');
  await user.press(await screen.findByRole('checkbox', { name: /Круасан з мигдалем/ }));
  await user.press(screen.getByRole('checkbox', { name: /Багет житній/ }));
}

describe('Майстер «Новий сюрприз»', () => {
  it('фото пакунка понад 5 МБ відхиляється ще до надсилання; галерея стискає фото', async () => {
    mockPick.mockResolvedValueOnce({ canceled: false, assets: [{ uri: 'file:///big.jpg', mimeType: 'image/jpeg', fileSize: 6_000_000 }] });
    const t = setup();
    await t.show();
    await t.user.press(screen.getByRole('button', { name: 'Додати фото, виберіть із галереї телефону' }));
    expect(await screen.findByText('Фото завелике — до 5 МБ. Виберіть інше фото.')).toBeOnTheScreen();
    expect(mockPick).toHaveBeenCalledWith(expect.objectContaining({ quality: 0.7 }));
    expect(screen.queryByRole('button', { name: 'Змінити фото' })).toBeNull();
  });

  it('1/2: категорія дає назву, галочки — «Може містити»; без позицій «Далі» пояснює чому (TC-1.1 – TC-1.4, П10, П14)', async () => {
    const t = setup();
    await t.show();
    expect(screen.getByText('Новий сюрприз · 1/2')).toBeOnTheScreen();
    expect(screen.getByText('Покупець бачить категорію, фото й орієнтовну вартість, але не знає точного складу пакунка.')).toBeOnTheScreen();
    expect(await screen.findByRole('checkbox', { name: /Круасан з мигдалем/ })).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Далі' })).toBeEnabled();
    await t.user.press(screen.getByRole('button', { name: 'Далі' }));
    expect(screen.getByText('Позначте хоча б одну позицію меню.')).toBeOnTheScreen();
    expect(screen.getByText('Новий сюрприз · 1/2')).toBeOnTheScreen();
    await fillStepOne(t.user);
    expect(screen.getByText('Назва лота: «Сюрприз · Випічка»')).toBeOnTheScreen();
    expect(await screen.findByText('Глютен, Горіхи, Молоко')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Далі' })).toBeEnabled();
  });

  it('без категорії далі не пускає й пояснює чому (TC-1.6)', async () => {
    const t = setup();
    await t.show();
    await t.user.press(await screen.findByRole('checkbox', { name: /Круасан з мигдалем/ }));
    await t.user.press(screen.getByRole('button', { name: 'Далі' }));
    expect(screen.getByText('Вкажіть категорію, наприклад «Випічка».')).toBeOnTheScreen();
    expect(screen.getByText('Новий сюрприз · 1/2')).toBeOnTheScreen();
  });

  it('2/2: підказки системи, підсумок і збереження чернетки без ручних значень (TC-2.2, TC-2.19)', async () => {
    const t = setup();
    await t.show();
    await fillStepOne(t.user);
    await t.user.press(screen.getByRole('button', { name: 'Далі' }));
    expect(screen.getByText('Новий сюрприз · 2/2')).toBeOnTheScreen();
    await waitFor(() => expect(screen.getByLabelText('Орієнтовна вартість')).toHaveDisplayValue('143,00'));
    expect(screen.getByLabelText('Ціна пакунка')).toHaveDisplayValue('71,00');
    expect(screen.getByText('Сума цін позначених позицій. Можна змінити.')).toBeOnTheScreen();
    expect(screen.getByText('Вартість мінус знижка закладу 50 %, округлено до гривні.')).toBeOnTheScreen();
    expect(screen.getByText('Підсумок')).toBeOnTheScreen();
    expect(screen.getByTestId('surprise-tag')).toBeOnTheScreen();

    await t.user.press(screen.getByRole('button', { name: 'Зберегти чернетку' }));
    await waitFor(() => expect(t.onSaved).toHaveBeenCalledTimes(1));
    const [lot, published] = t.onSaved.mock.calls[0] as [Record<string, unknown>, boolean];
    expect(published).toBe(false);
    expect(lot).toMatchObject({ name: 'Сюрприз · Випічка', status: 'draft', base_price_minor: 7100, estimated_value_manual: false, price_manual: false });
  });

  it('2/2: пропозиція ціни — від знижки закладу з «Ціни лотів» (TC-3.13)', async () => {
    const t = setup();
    await t.backend.pricing.update({ lot_discount_percent: 30 });
    await t.show();
    await fillStepOne(t.user);
    await t.user.press(screen.getByRole('button', { name: 'Далі' }));
    await waitFor(() => expect(screen.getByLabelText('Ціна пакунка')).toHaveDisplayValue('100,00'));
    expect(screen.getByText('Вартість мінус знижка закладу 30 %, округлено до гривні.')).toBeOnTheScreen();
  });

  it('2/2: адміністратор бачить «Нижче собівартості» з порогом, коли ціна нижча за поріг пакунка (PRD 4.12)', async () => {
    const backend = createMockBackend({ delayMs: 0 });
    const lots = { ...backend.lots, quoteSurprise: async (ids: string[]) => ({ ...(await backend.lots.quoteSurprise(ids)), price_floor_minor: 9000 }) };
    const user = userEvent.setup();
    await render(<ThemeProvider><SurpriseWizardScreen lots={lots} menu={backend.menu} admin onClose={jest.fn()} onSaved={jest.fn()} /></ThemeProvider>);
    await fillStepOne(user);
    await user.press(screen.getByRole('button', { name: 'Далі' }));
    await waitFor(() => expect(screen.getByLabelText('Ціна пакунка')).toHaveDisplayValue('71,00'));
    expect(screen.getByText(`Нижче собівартості (${formatMoney(9000)}).`)).toBeOnTheScreen();
    await user.clear(screen.getByLabelText('Ціна пакунка'));
    await user.type(screen.getByLabelText('Ціна пакунка'), '95');
    expect(screen.queryByText(`Нижче собівартості (${formatMoney(9000)}).`)).toBeNull();
    expect(screen.getByText('Вартість мінус знижка закладу 50 %, округлено до гривні.')).toBeOnTheScreen();
  });

  it('2/2: касир бачить «Нижче собівартості» без суми лише за збереженою ціною (PRD 4.12)', async () => {
    const backend = createMockBackend({ delayMs: 0 });
    const lot = await backend.lots.createSurprise({ surprise_hint: 'Випічка', menu_item_ids: ['menu-croissant', 'menu-bread'], base_price_minor: 6000, quantity: 3, pickup_from: '2026-12-11T17:00:00.000Z', pickup_to: '2026-12-11T19:00:00.000Z' });
    const lots = { ...backend.lots, get: async (id: string) => ({ ...(await backend.lots.get(id)), below_cost: true }) };
    const user = userEvent.setup();
    await render(<ThemeProvider><SurpriseWizardScreen lots={lots} menu={backend.menu} lotId={lot.id} onClose={jest.fn()} onSaved={jest.fn()} /></ThemeProvider>);
    await waitFor(() => expect(screen.getByLabelText('Категорія')).toHaveDisplayValue('Випічка'));
    await user.press(screen.getByRole('button', { name: 'Далі' }));
    expect(screen.getByText('Нижче собівартості.')).toBeOnTheScreen();
  });

  it('ціна не менша за вартість — помилка під полем, нічого не збережено (TC-2.8, TC-2.11)', async () => {
    const t = setup();
    await t.show();
    await fillStepOne(t.user);
    await t.user.press(screen.getByRole('button', { name: 'Далі' }));
    await waitFor(() => expect(screen.getByLabelText('Ціна пакунка')).toHaveDisplayValue('71,00'));
    await t.user.clear(screen.getByLabelText('Ціна пакунка'));
    await t.user.type(screen.getByLabelText('Ціна пакунка'), '150');
    await t.user.press(screen.getByRole('button', { name: 'Опублікувати' }));
    expect(screen.getByText('Ціна має бути меншою за орієнтовну вартість, інакше покупець нічого не заощадить.')).toBeOnTheScreen();
    expect(t.onSaved).not.toHaveBeenCalled();
  });

  it('«Назад» зберігає введене (Done when 8b)', async () => {
    const t = setup();
    await t.show();
    await fillStepOne(t.user);
    await t.user.press(screen.getByRole('button', { name: 'Далі' }));
    await t.user.press(screen.getByRole('button', { name: 'Назад' }));
    expect(screen.getByLabelText('Категорія')).toHaveDisplayValue('Випічка');
    expect(screen.getByRole('checkbox', { name: /Круасан з мигдалем/ })).toBeChecked();
  });

  it('повтор після помилки мережі публікує той самий лот, а не другий (TC-4.23, Done when 8b)', async () => {
    let fail = true;
    const create = jest.fn();
    const t = setup((base) => ({
      ...base,
      createSurprise: (input) => {
        create();
        return base.createSurprise(input);
      },
      publish: (id) => {
        if (fail) {
          fail = false;
          return Promise.reject(new LotError('NETWORK'));
        }
        return base.publish(id);
      },
    }));
    await t.show();
    await fillStepOne(t.user);
    await t.user.press(screen.getByRole('button', { name: 'Далі' }));
    await waitFor(() => expect(screen.getByLabelText('Ціна пакунка')).toHaveDisplayValue('71,00'));
    await t.user.press(screen.getByRole('button', { name: 'Опублікувати' }));
    expect(await screen.findByText('Не вдалося зберегти. Перевірте звʼязок і спробуйте ще раз.')).toBeOnTheScreen();
    await t.user.press(screen.getByRole('button', { name: 'Опублікувати' }));
    await waitFor(() => expect(t.onSaved).toHaveBeenCalledTimes(1));
    expect(create).toHaveBeenCalledTimes(1);
    expect(t.onSaved.mock.calls[0]?.[1]).toBe(true);
    expect((await t.service.list('active')).filter((l) => l.is_surprise)).toHaveLength(1);
  });

  it('зміна ціни після невдалої публікації йде на сервер, а не губиться', async () => {
    let fail = true;
    const t = setup((base) => ({
      ...base,
      publish: (id) => {
        if (fail) {
          fail = false;
          return Promise.reject(new LotError('NETWORK'));
        }
        return base.publish(id);
      },
    }));
    await t.show();
    await fillStepOne(t.user);
    await t.user.press(screen.getByRole('button', { name: 'Далі' }));
    await waitFor(() => expect(screen.getByLabelText('Ціна пакунка')).toHaveDisplayValue('71,00'));
    await t.user.press(screen.getByRole('button', { name: 'Опублікувати' }));
    expect(await screen.findByText('Не вдалося зберегти. Перевірте звʼязок і спробуйте ще раз.')).toBeOnTheScreen();
    await t.user.clear(screen.getByLabelText('Ціна пакунка'));
    await t.user.type(screen.getByLabelText('Ціна пакунка'), '60');
    await t.user.press(screen.getByRole('button', { name: 'Опублікувати' }));
    await waitFor(() => expect(t.onSaved).toHaveBeenCalledTimes(1));
    const [lot] = t.onSaved.mock.calls[0] as [{ id: string; base_price_minor: number }];
    expect(lot.base_price_minor).toBe(6000);
    expect((await t.service.get(lot.id)).base_price_minor).toBe(6000);
    expect((await t.service.list('active')).filter((l) => l.is_surprise)).toHaveLength(1);
  });

  it('меню не завантажилось — «Спробувати ще раз» завантажує його знову', async () => {
    const backend = createMockBackend({ delayMs: 0 });
    const list = backend.menu.list.bind(backend.menu);
    let fail = true;
    const menu = { ...backend.menu, list: () => (fail ? ((fail = false), Promise.reject(new Error('offline'))) : list()) };
    const user = userEvent.setup();
    await render(<ThemeProvider><SurpriseWizardScreen lots={backend.lots} menu={menu} onClose={jest.fn()} onSaved={jest.fn()} /></ThemeProvider>);
    expect(await screen.findByText('Не вдалося завантажити меню. Перевірте звʼязок і спробуйте ще раз.')).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Спробувати ще раз' }));
    expect(await screen.findByRole('checkbox', { name: /Круасан з мигдалем/ })).toBeOnTheScreen();
    expect(screen.queryByText('Не вдалося завантажити меню. Перевірте звʼязок і спробуйте ще раз.')).toBeNull();
  });

  it('позиції без алергенів — банер-попередження (TC-1.9, PRD 4.13.1)', async () => {
    const t = setup((base) => ({
      ...base,
      quoteSurprise: async (ids) => ({ ...(await base.quoteSurprise(ids)), menu_items_without_allergens: [ids[0] ?? ''] }),
    }));
    await t.show();
    await fillStepOne(t.user);
    expect(await screen.findByText('У деяких позицій не вказано алергени. Покупець побачить лише відомі.')).toBeOnTheScreen();
  });
});

describe('Зі Snap & Sell (TC-6.7, PRD 4.13.5)', () => {
  it('позначені з фото — з галочкою; запропоновані — першими, без галочки', async () => {
    const backend = createMockBackend({ delayMs: 0 });
    await render(<ThemeProvider><SurpriseWizardScreen lots={backend.lots} menu={backend.menu} initialMenuItemIds={['menu-croissant']} suggestedMenuItemIds={['menu-bread']} onClose={jest.fn()} onSaved={jest.fn()} /></ThemeProvider>);
    const boxes = await screen.findAllByRole('checkbox');
    expect(boxes[0]).toHaveAccessibleName(/Багет житній/);
    expect(boxes[0]).not.toBeChecked();
    expect(screen.getByRole('checkbox', { name: /Круасан з мигдалем/ })).toBeChecked();
  });
});

describe('Зміна сюрпризу', () => {
  it('відкривається з поточними значеннями; зміна позицій йде на сервер, ручна ціна лишається (TC-7.17, TC-13.8)', async () => {
    const backend = createMockBackend({ delayMs: 0 });
    const lot = await backend.lots.createSurprise({ surprise_hint: 'Випічка', description: 'Залишки дня', menu_item_ids: ['menu-croissant', 'menu-bread'], base_price_minor: 6000, quantity: 3, pickup_from: '2026-12-11T17:00:00.000Z', pickup_to: '2026-12-11T19:00:00.000Z' });
    const update = jest.spyOn(backend.lots, 'updateSurprise');
    const onSaved = jest.fn();
    const user = userEvent.setup();
    await render(<ThemeProvider><SurpriseWizardScreen lots={backend.lots} menu={backend.menu} lotId={lot.id} onClose={jest.fn()} onSaved={onSaved} /></ThemeProvider>);
    expect(await screen.findByText('Змінити сюрприз · 1/2')).toBeOnTheScreen();
    await waitFor(() => expect(screen.getByLabelText('Категорія')).toHaveDisplayValue('Випічка'));
    expect(screen.getByLabelText('Опис (необовʼязково)')).toHaveDisplayValue('Залишки дня');
    await user.clear(screen.getByLabelText('Опис (необовʼязково)'));
    await user.type(screen.getByLabelText('Опис (необовʼязково)'), 'Вечірні залишки');
    expect(await screen.findByRole('checkbox', { name: /Багет житній/ })).toBeChecked();
    await user.press(screen.getByRole('checkbox', { name: /Багет житній/ }));
    await user.press(screen.getByRole('button', { name: 'Далі' }));
    expect(screen.getByLabelText('Ціна пакунка')).toHaveDisplayValue('60,00');
    await user.press(screen.getByRole('button', { name: 'Зберегти чернетку' }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    expect(update.mock.calls[0]?.[1]).toMatchObject({ version: 1, menu_item_ids: ['menu-croissant'], description: 'Вечірні залишки' });
    expect(update.mock.calls[0]?.[1]).not.toHaveProperty('base_price_minor');
    expect(onSaved.mock.calls[0]?.[0]).toMatchObject({ base_price_minor: 6000, price_manual: true, estimated_value_minor: 9500 });
  });
});
