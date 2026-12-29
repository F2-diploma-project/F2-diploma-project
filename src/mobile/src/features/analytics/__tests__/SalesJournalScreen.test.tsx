import { render, screen, userEvent, waitFor, within } from '@testing-library/react-native';
import type { ReactElement } from 'react';
import type { AnalyticsService } from '../../../data/analytics';
import { createMockBackend } from '../../../data/mockStore';
import { ThemeProvider } from '../../../theme';
import { SalesJournalScreen } from '../SalesJournalScreen';

jest.mock('react-native/Libraries/Utilities/useColorScheme', () => ({ __esModule: true, default: () => 'light' }));

const wrap = (ui: ReactElement) => render(<ThemeProvider>{ui}</ThemeProvider>);
// Понеділок, 21 грудня 2026 року, 20:05.
const now = () => new Date('2026-12-21T20:05:00');
const service = (opts: Parameters<typeof createMockBackend>[0] = {}) => createMockBackend({ delayMs: 0, now, ...opts }).analytics;
const open = (s: AnalyticsService = service()) => wrap(<SalesJournalScreen service={s} now={now} onBack={jest.fn()} onClose={jest.fn()} />);

describe('Журнал продажів', () => {
  it('сьогодні: підсумок, кожен продаж зі станом видачі', async () => {
    await open();
    expect(await screen.findByLabelText('Продано сьогодні, 333,00 ₴, 4 замовлення')).toBeOnTheScreen();
    expect(screen.getByLabelText('Продано товарів, 8 шт, видано 4 шт')).toBeOnTheScreen();
    const cards = screen.getAllByTestId('sale-card');
    expect(cards).toHaveLength(4);
    expect(within(cards[0]).getByText('Сирник із родзинками')).toBeOnTheScreen();
    expect(within(cards[0]).getByText('60,00 ₴')).toBeOnTheScreen();
    expect(within(cards[0]).getByText('× 3 · 20,00 ₴ · куплено о 19:42')).toBeOnTheScreen();
    expect(within(cards[0]).getByText('Очікує видачі')).toBeOnTheScreen();
    expect(within(cards[1]).getByText('Не забрали')).toBeOnTheScreen();
    expect(within(cards[2]).getByText('Видано о 18:20')).toBeOnTheScreen();
  });

  it('7 днів: продажі за днями з сумою дня', async () => {
    const user = userEvent.setup();
    await open();
    await screen.findAllByTestId('sale-card');
    await user.press(screen.getByRole('tab', { name: '7 днів' }));
    expect(await screen.findByRole('header', { name: 'Сьогодні, понеділок 21 грудня · 333,00 ₴' })).toBeOnTheScreen();
    expect(screen.getByRole('header', { name: 'Вчора, неділя 20 грудня · 185,00 ₴' })).toBeOnTheScreen();
    expect(screen.getByRole('header', { name: 'Субота, 19 грудня · 185,00 ₴' })).toBeOnTheScreen();
  });

  it('фільтр за станом змінює список, а не підсумок', async () => {
    const user = userEvent.setup();
    await open();
    await screen.findAllByTestId('sale-card');
    await user.press(screen.getByRole('radio', { name: 'Не забрали' }));
    expect(await screen.findAllByTestId('sale-card')).toHaveLength(1);
    expect(screen.getByRole('radio', { name: 'Не забрали' })).toBeChecked();
    expect(screen.getByLabelText('Продано сьогодні, 333,00 ₴, 4 замовлення')).toBeOnTheScreen();
  });

  it('продажів немає — порожній стан', async () => {
    await open(service({ sales: 'none' }));
    expect(await screen.findByRole('header', { name: 'Продажів ще немає' })).toBeOnTheScreen();
  });

  it('немає звʼязку — повтор', async () => {
    await open(service({ fail: true }));
    expect(await screen.findByRole('button', { name: 'Спробувати ще раз' })).toBeOnTheScreen();
  });
});

describe('Журнал продажів: чеки й повернення', () => {
  const receipt = (status: 'pending' | 'issued' | 'failed') => ({ status, fiscal_number: null, receipt_url: null, issued_at: null, error_code: null, refund: null });

  it('мітка чека поруч зі станом видачі; повернений продаж — «Повернено»; картка відкриває замовлення', async () => {
    const base = service();
    const s: AnalyticsService = {
      ...base,
      sales: async (query) => {
        const journal = await base.sales(query);
        const marks = [receipt('issued'), receipt('pending'), receipt('failed'), null];
        return {
          ...journal,
          items: journal.items.map((item, i) => ({ ...item, ...(i === 3 ? { state: 'refunded' as const } : {}), fiscal_receipt: marks[i] ?? null })),
        };
      },
    };
    const onOpenOrder = jest.fn();
    const user = userEvent.setup();
    await wrap(<SalesJournalScreen service={s} now={now} onBack={jest.fn()} onClose={jest.fn()} onOpenOrder={onOpenOrder} />);

    const cards = await screen.findAllByTestId('sale-card');
    expect(within(cards[0]).getByText('Чек видано')).toBeOnTheScreen();
    expect(within(cards[1]).getByText('Чек формується')).toBeOnTheScreen();
    expect(within(cards[2]).getByText('Чек не видано')).toBeOnTheScreen();
    expect(within(cards[3]).getByText('Повернено')).toBeOnTheScreen();
    expect(within(cards[3]).queryByText(/^Чек /)).toBeNull();
    await user.press(cards[0]);
    expect(onOpenOrder).toHaveBeenCalledWith(expect.any(String));
  });

  it('фільтр «Повернено»', async () => {
    const user = userEvent.setup();
    await open();
    await screen.findAllByTestId('sale-card');
    expect(screen.getByRole('radio', { name: 'Повернено' })).toBeOnTheScreen();
    await user.press(screen.getByRole('radio', { name: 'Повернено' }));
    await waitFor(() => expect(screen.queryAllByTestId('sale-card')).toHaveLength(0));
  });
});
