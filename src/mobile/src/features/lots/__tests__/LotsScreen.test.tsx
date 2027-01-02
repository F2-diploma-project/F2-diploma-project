import { render, screen, userEvent, waitFor } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { ThemeProvider } from '../../../theme';
import { createMockLotsService, FIXTURE_LOTS } from '../../../data/mockLots';
import { LotsScreen, UNDO_MS } from '../LotsScreen';

jest.mock('react-native/Libraries/Utilities/useColorScheme', () => ({ __esModule: true, default: () => 'light' }));

const show = (props: Partial<Parameters<typeof LotsScreen>[0]> = {}) =>
  render(<ThemeProvider><LotsScreen service={createMockLotsService({ delayMs: 0 })} {...props} /></ThemeProvider>);

describe('Екран «Лоти» касира', () => {
  it('спершу показує завантаження, потім активні лоти', async () => {
    await show();
    expect(screen.getByText('Завантажуємо лоти…')).toBeOnTheScreen();
    expect(await screen.findByText('Круасан з мигдалем')).toBeOnTheScreen();
    expect(screen.getByText('Кіш зі шпинатом')).toBeOnTheScreen();
    expect(screen.queryByText('Сирник із родзинками')).toBeNull();
  });

  it('головна дія стоїть над нижньою навігацією 24 від низу екрана (iPhone)', async () => {
    const metrics = { frame: { x: 0, y: 0, width: 402, height: 874 }, insets: { top: 62, left: 0, right: 0, bottom: 34 } };
    await render(<SafeAreaProvider initialMetrics={metrics}><ThemeProvider><LotsScreen service={createMockLotsService({ delayMs: 0 })} /></ThemeProvider></SafeAreaProvider>);
    await screen.findByText('Круасан з мигдалем');
    // навігація: 24 знизу (дизайн-система), висота 70; між нею й кнопкою 12
    expect(StyleSheet.flatten(screen.getByTestId('lots-footer').props.style).bottom).toBe(24 + 70 + 12);
  });

  it('сюрприз у списку має мітку «Сюрприз», звичайні лоти — ні (TC-14.1, TC-14.4)', async () => {
    const base = createMockLotsService({ delayMs: 0 });
    const service = {
      ...base,
      list: async (status: Parameters<typeof base.list>[0]) => {
        const lots = await base.list(status);
        return lots.map((lot, i) => (i === 0 ? { ...lot, name: 'Сюрприз · Випічка', is_surprise: true } : lot));
      },
    };
    await render(<ThemeProvider><LotsScreen service={service} /></ThemeProvider>);
    expect(await screen.findByText('Випічка')).toBeOnTheScreen();
    expect(screen.queryByText('Сюрприз · Випічка')).toBeNull();
    // Екранний зчитувач чує повну назву.
    expect(screen.getByLabelText(/^Сюрприз · Випічка/)).toBeOnTheScreen();
    expect(screen.getAllByTestId('surprise-tag')).toHaveLength(1);
  });

  it('кількість у вкладках', async () => {
    await show();
    expect(await screen.findByRole('tab', { name: 'Активні · 4' })).toBeSelected();
    expect(screen.getByRole('tab', { name: 'Чернетки · 2' })).toBeOnTheScreen();
  });

  it('вкладка «Чернетки» — банер і чернетки', async () => {
    const user = userEvent.setup();
    await show();
    await user.press(await screen.findByRole('tab', { name: 'Чернетки · 2' }));
    expect(await screen.findByText('Сирник із родзинками')).toBeOnTheScreen();
    expect(screen.getByText(/Чернетки з фото вітрини/)).toBeOnTheScreen();
  });

  describe('«Новий сюрприз» — останній рядок списку (PRD 4.15.3, TC-14.5, TC-14.6)', () => {
    it('на «Активних» і «Чернетках» кнопка стоїть після лотів і відкриває майстер', async () => {
      const user = userEvent.setup();
      const onNewSurprise = jest.fn();
      await show({ onNewSurprise });
      await screen.findByText('Круасан з мигдалем');
      await user.press(screen.getByRole('button', { name: 'Новий сюрприз' }));
      expect(onNewSurprise).toHaveBeenCalledTimes(1);
      await user.press(screen.getByRole('tab', { name: 'Чернетки · 2' }));
      await screen.findByText('Сирник із родзинками');
      expect(screen.getByRole('button', { name: 'Новий сюрприз' })).toBeOnTheScreen();
    });

    it('у порожньому стані — під текстом; на «Розпроданих» і без обробника кнопки немає', async () => {
      const user = userEvent.setup();
      await render(<ThemeProvider><LotsScreen service={createMockLotsService({ delayMs: 0, lots: [] })} onNewSurprise={jest.fn()} /></ThemeProvider>);
      expect(await screen.findByText('Активних лотів немає')).toBeOnTheScreen();
      expect(screen.getByRole('button', { name: 'Новий сюрприз' })).toBeOnTheScreen();
      await user.press(screen.getByRole('tab', { name: 'Розпродані' }));
      await waitFor(() => expect(screen.queryByRole('button', { name: 'Новий сюрприз' })).toBeNull());
    });

    it('сюрприз відкривається в майстрі сюрпризу, звичайна чернетка — у редакторі лота (TC-7.17)', async () => {
      const user = userEvent.setup();
      const base = createMockLotsService({ delayMs: 0 });
      const service = { ...base, list: async (status: Parameters<typeof base.list>[0]) => (await base.list(status)).map((lot, i) => (i === 0 ? { ...lot, name: 'Сюрприз · Випічка', is_surprise: true } : lot)) };
      const onOpenSurprise = jest.fn();
      const onOpenLot = jest.fn();
      await render(<ThemeProvider><LotsScreen service={service} onOpenSurprise={onOpenSurprise} onOpenLot={onOpenLot} /></ThemeProvider>);
      await user.press(await screen.findByLabelText(/^Сюрприз · Випічка/));
      expect(onOpenSurprise).toHaveBeenCalledTimes(1);
      expect(onOpenLot).not.toHaveBeenCalled();
    });

    it('активний звичайний лот відкривається в редакторі лота', async () => {
      const user = userEvent.setup();
      const service = createMockLotsService({ delayMs: 0 });
      const [active] = await service.list('active');
      const onOpenLot = jest.fn();
      await render(<ThemeProvider><LotsScreen service={service} onOpenLot={onOpenLot} /></ThemeProvider>);
      await user.press(await screen.findByLabelText(new RegExp(`^${active.name}`)));
      expect(onOpenLot).toHaveBeenCalledWith(active.id);
    });

    it('без обробника кнопки немає', async () => {
      await show();
      await screen.findByText('Круасан з мигдалем');
      expect(screen.queryByRole('button', { name: 'Новий сюрприз' })).toBeNull();
    });
  });

  it('порожній список', async () => {
    await render(<ThemeProvider><LotsScreen service={createMockLotsService({ delayMs: 0, lots: [] })} /></ThemeProvider>);
    expect(await screen.findByText('Активних лотів немає')).toBeOnTheScreen();
  });

  it('немає звʼязку → повторна спроба', async () => {
    const user = userEvent.setup();
    const failing = createMockLotsService({ delayMs: 0, fail: true });
    const ok = createMockLotsService({ delayMs: 0 });
    const service = { ...failing, list: jest.fn(failing.list).mockImplementationOnce(failing.list).mockImplementation(ok.list), counts: ok.counts };
    await render(<ThemeProvider><LotsScreen service={service} /></ThemeProvider>);
    expect(await screen.findByText('Немає звʼязку')).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Спробувати ще раз' }));
    expect(await screen.findByText('Круасан з мигдалем')).toBeOnTheScreen();
  });

  it('після публікації — сповіщення, «Скасувати» повертає лот у чернетки', async () => {
    const user = userEvent.setup();
    const service = createMockLotsService({ delayMs: 0 });
    const spy = jest.spyOn(service, 'unpublish');
    const bread = FIXTURE_LOTS.find((l) => l.id === 'lot-bread')!;
    await render(<ThemeProvider><LotsScreen service={service} publishedLotId={bread.id} /></ThemeProvider>);
    expect(await screen.findByRole('alert')).toHaveTextContent(/Лот опубліковано/);
    await user.press(screen.getByRole('button', { name: 'Скасувати' }));
    expect(spy).toHaveBeenCalledWith(bread.id);
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    expect(await service.get(bread.id)).toMatchObject({ status: 'draft' });
  });

  it('«Скасувати», коли лот уже купують, — пояснення, лот лишається в продажу', async () => {
    const user = userEvent.setup();
    const service = createMockLotsService({ delayMs: 0 });
    // На «Круасан з мигдалем» у заглушці є тестове замовлення.
    await render(<ThemeProvider><LotsScreen service={service} publishedLotId="lot-croissant" /></ThemeProvider>);
    await screen.findByRole('alert');
    await user.press(screen.getByRole('button', { name: 'Скасувати' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Лот уже купують — його можна лише зняти з продажу');
    expect(await service.get('lot-croissant')).toMatchObject({ status: 'active' });
  });

  it('широкої кнопки «Сфотографувати вітрину» на екрані немає — вона кругла біля навігації', async () => {
    await show();
    await screen.findByText('Круасан з мигдалем');
    expect(screen.queryByRole('button', { name: 'Сфотографувати вітрину' })).toBeNull();
  });

  describe('пошук', () => {
    it('лупа відкриває поле в шапці й шукає за назвою в поточній вкладці', async () => {
      const user = userEvent.setup();
      await show();
      await screen.findByText('Круасан з мигдалем');
      await user.press(screen.getByRole('button', { name: 'Пошук лотів' }));
      await user.type(screen.getByLabelText('Пошук лотів'), 'кіш');
      expect(screen.getByText('Кіш зі шпинатом')).toBeOnTheScreen();
      expect(screen.queryByText('Круасан з мигдалем')).toBeNull();
      // вкладки лишаються на місці
      expect(screen.getByRole('tab', { name: 'Активні · 4' })).toBeOnTheScreen();
    });

    it('нічого не знайдено → порожній стан, «Очистити пошук» повертає список', async () => {
      const user = userEvent.setup();
      await show();
      await screen.findByText('Круасан з мигдалем');
      await user.press(screen.getByRole('button', { name: 'Пошук лотів' }));
      await user.type(screen.getByLabelText('Пошук лотів'), 'піца');
      expect(screen.getByText('Нічого не знайдено')).toBeOnTheScreen();
      await user.press(screen.getByRole('button', { name: 'Очистити пошук' }));
      expect(await screen.findByText('Круасан з мигдалем')).toBeOnTheScreen();
    });

    it('«Закрити пошук» повертає заголовок і повний список', async () => {
      const user = userEvent.setup();
      await show();
      await screen.findByText('Круасан з мигдалем');
      await user.press(screen.getByRole('button', { name: 'Пошук лотів' }));
      await user.type(screen.getByLabelText('Пошук лотів'), 'кіш');
      await user.press(screen.getByRole('button', { name: 'Закрити пошук' }));
      expect(screen.getByRole('header', { name: 'Лоти' })).toBeOnTheScreen();
      expect(screen.getByText('Круасан з мигдалем')).toBeOnTheScreen();
    });

    it('перемикання вкладки шукає в новій вкладці', async () => {
      const user = userEvent.setup();
      await show();
      await screen.findByText('Круасан з мигдалем');
      await user.press(screen.getByRole('button', { name: 'Пошук лотів' }));
      await user.type(screen.getByLabelText('Пошук лотів'), 'сирник');
      expect(screen.getByText('Нічого не знайдено')).toBeOnTheScreen();
      await user.press(screen.getByRole('tab', { name: 'Чернетки · 2' }));
      expect(await screen.findByText('Сирник із родзинками')).toBeOnTheScreen();
    });
  });
});

describe('Лоти: знахідки UX-оцінки', () => {
  it('дві чернетки з однаковою назвою — обидві з міткою «Така чернетка вже є» (П9)', async () => {
    const service = createMockLotsService({ delayMs: 0 });
    const [draft] = await service.list('draft');
    await service.create({ name: ` ${draft.name.toUpperCase()} `, base_price_minor: 3000, quantity: 1, pickup_from: draft.pickup_to, pickup_to: draft.pickup_to, allergens: [] });
    await render(<ThemeProvider><LotsScreen service={service} initialTab="draft" /></ThemeProvider>);
    await waitFor(() => expect(screen.getAllByTestId('duplicate')).toHaveLength(2));
  });

  it('повідомлення з «Скасувати» тримається 10 с (П12)', () => {
    expect(UNDO_MS).toBe(10_000);
  });
});

describe('сповіщення після видалення чернетки', () => {
  it('«Чернетку видалено.» на вкладці «Чернетки»', async () => {
    await render(<ThemeProvider><LotsScreen service={createMockLotsService({ delayMs: 0 })} initialTab="draft" notice="Чернетку видалено." /></ThemeProvider>);
    expect(await screen.findByText('Чернетку видалено.')).toBeOnTheScreen();
  });
});
