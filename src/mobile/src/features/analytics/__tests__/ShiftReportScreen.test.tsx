import { render, screen, userEvent, within } from '@testing-library/react-native';
import type { ReactElement } from 'react';
import { createMockBackend } from '../../../data/mockStore';
import { ThemeProvider } from '../../../theme';
import { ShiftReportScreen } from '../ShiftReportScreen';

jest.mock('react-native/Libraries/Utilities/useColorScheme', () => ({ __esModule: true, default: () => 'light' }));

const wrap = (ui: ReactElement) => render(<ThemeProvider>{ui}</ThemeProvider>);
// Понеділок, 21 грудня 2026 року, 20:05.
const now = () => new Date('2026-12-21T20:05:00');
const service = (opts: Parameters<typeof createMockBackend>[0] = {}) => createMockBackend({ delayMs: 0, now, ...opts }).analytics;
const open = (opts: Parameters<typeof createMockBackend>[0] = {}) => wrap(<ShiftReportScreen service={service(opts)} now={now} onBack={jest.fn()} />);

describe('Звіт за зміну', () => {
  it('підсумок дня і пʼять рядків чисел кожної позиції — зі штуками й грошима', async () => {
    await open();
    expect(await screen.findByLabelText('Продано, 340,00 ₴, 7 шт · видано 4 · очікує 1 · не забрали 2')).toBeOnTheScreen();
    expect(screen.getByLabelText('Не продано, 200,00 ₴, 4 шт · ще в продажу 2')).toBeOnTheScreen();
    expect(screen.getByText('Позиції · понеділок, 21 грудня · опубліковано 13 шт')).toBeOnTheScreen();
    // П25: лише стрілка «Назад», без хрестика
    expect(screen.getByRole('button', { name: 'Назад' })).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Закрити' })).toBeNull();
    const [croissant, bread] = screen.getAllByTestId('shift-item');
    expect(within(croissant).getByLabelText('Опубліковано: 10 шт')).toBeOnTheScreen();
    expect(within(croissant).getByLabelText('Продано: 6 шт · 300,00 ₴')).toBeOnTheScreen();
    expect(within(croissant).getByLabelText('Не продано: 4 шт · 200,00 ₴')).toBeOnTheScreen();
    expect(within(croissant).getAllByTestId('row-divider')).toHaveLength(4);
    expect(within(bread).getByText('Ще в продажу: 2')).toBeOnTheScreen();
    expect(within(bread).getByLabelText('Не продано: 0 шт')).toBeOnTheScreen();
  });

  it('вчора: залишок, що був у продажу, списано', async () => {
    const user = userEvent.setup();
    await open();
    await screen.findAllByTestId('shift-item');
    await user.press(screen.getByRole('tab', { name: 'Вчора' }));
    expect(await screen.findByText('Позиції · неділя, 20 грудня · опубліковано 13 шт')).toBeOnTheScreen();
    expect(screen.queryByText('Ще в продажу: 2')).toBeNull();
  });

  it('сюрприз — звичайна позиція з міткою «Сюрприз», окремого підсумку сюрпризів немає (TC-12.2, PRD 4.15)', async () => {
    const base = service();
    const svc = { ...base, shiftReport: async (date?: string) => { const r = await base.shiftReport(date); return { ...r, items: r.items.map((item, i) => (i === 0 ? { ...item, lot_name: 'Сюрприз · Випічка', is_surprise: true } : item)) }; } };
    await wrap(<ShiftReportScreen service={svc} now={now} onBack={jest.fn()} />);
    const [surprise, plain] = await screen.findAllByTestId('shift-item');
    expect(within(surprise as never).getByText('Випічка')).toBeOnTheScreen();
    expect(within(surprise as never).getByTestId('surprise-tag')).toBeOnTheScreen();
    expect(within(plain as never).queryByTestId('surprise-tag')).toBeNull();
    expect(screen.queryByText(/^Сюрпризи/)).toBeNull();
  });

  it('нічого не публікували — порожній стан', async () => {
    await open({ sales: 'none' });
    expect(await screen.findByRole('header', { name: 'Цього дня нічого не публікували' })).toBeOnTheScreen();
  });

  it('немає звʼязку — повтор', async () => {
    await open({ fail: true });
    expect(await screen.findByRole('button', { name: 'Спробувати ще раз' })).toBeOnTheScreen();
  });
});
