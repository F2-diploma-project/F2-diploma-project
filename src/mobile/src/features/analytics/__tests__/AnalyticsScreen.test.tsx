import { render, screen, userEvent } from '@testing-library/react-native';
import type { ReactElement } from 'react';
import type { AnalyticsService } from '../../../data/analytics';
import { createMockBackend } from '../../../data/mockStore';
import { ThemeProvider } from '../../../theme';
import { AnalyticsScreen } from '../AnalyticsScreen';

jest.mock('react-native/Libraries/Utilities/useColorScheme', () => ({ __esModule: true, default: () => 'light' }));

const wrap = (ui: ReactElement) => render(<ThemeProvider>{ui}</ThemeProvider>);
// Пʼятниця, 4 грудня 2026 року, 20:05.
const now = () => new Date('2026-12-04T20:05:00');
const service = (opts: Parameters<typeof createMockBackend>[0] = {}) => createMockBackend({ delayMs: 0, now, ...opts }).analytics;

describe('Аналітика', () => {
  it('7 днів: відновлений дохід, врятовані товари й порівняння з минулим тижнем', async () => {
    await wrap(<AnalyticsScreen service={service()} now={now} />);
    expect(await screen.findByText('12 300,00 ₴')).toBeOnTheScreen();
    expect(screen.getByText('182 шт')).toBeOnTheScreen();
    expect(screen.getByText('+18 % до минулого тижня')).toBeOnTheScreen();
    expect(screen.getByText(/^\+\d+ шт до минулого тижня$/)).toBeOnTheScreen();
    expect(screen.getByRole('tab', { name: '7 днів' })).toBeSelected();
  });

  it('плашка іконки в картці показника — по центру висоти підпису (рішення Марії, 2026-12-07)', async () => {
    await wrap(<AnalyticsScreen service={service()} now={now} />);
    await screen.findByText('12 300,00 ₴');
    for (const head of screen.getAllByTestId('metric-head')) expect(head).toHaveStyle({ alignItems: 'center' });
  });

  it('графік за тиждень: сім днів, найкращий день, значення в тисячах', async () => {
    await wrap(<AnalyticsScreen service={service()} now={now} />);
    expect(await screen.findByText('Продажі за тиждень, тис. ₴')).toBeOnTheScreen();
    for (const day of ['Сб', 'Нд', 'Пн', 'Вт', 'Ср', 'Чт', 'Пт']) expect(screen.getByText(day)).toBeOnTheScreen();
    expect(screen.getByText('2,6')).toBeOnTheScreen();
    expect(screen.getByText('Найкращий день — пʼятниця.')).toBeOnTheScreen();
    expect(screen.getByLabelText(/^Продажі за тиждень: .*Пт 2,6 тис\. ₴/)).toBeOnTheScreen();
  });

  it('перемикач на 30 днів', async () => {
    const user = userEvent.setup();
    await wrap(<AnalyticsScreen service={service()} now={now} />);
    await screen.findByText('Продажі за тиждень, тис. ₴');
    await user.press(screen.getByRole('tab', { name: '30 днів' }));
    expect(await screen.findByText('Продажі за 30 днів, тис. ₴')).toBeOnTheScreen();
    // П6: підписи дат повністю, кожен 7-й день від сьогодні: «6 лист.» … «4 груд.»
    expect(screen.getByText('6 лист.')).toBeOnTheScreen();
    expect(screen.getByText('4 груд.')).toBeOnTheScreen();
    expect(screen.getAllByText(/до попередніх 30 днів$/)).toHaveLength(2);
    expect(screen.getByRole('tab', { name: '30 днів' })).toBeSelected();
  });

  it('час оновлення', async () => {
    await wrap(<AnalyticsScreen service={service()} now={now} />);
    expect(await screen.findByText('Оновлено сьогодні о 20:05')).toBeOnTheScreen();
  });

  it('ще немає продажів — порожній стан без перемикача', async () => {
    await wrap(<AnalyticsScreen service={service({ sales: 'none' })} now={now} />);
    expect(await screen.findByRole('header', { name: 'Ще немає продажів' })).toBeOnTheScreen();
    expect(screen.getByText('Показники зʼявляться після першого виданого замовлення.')).toBeOnTheScreen();
    expect(screen.queryByRole('tab', { name: '7 днів' })).toBeNull();
  });

  it('не вдалося оновити — банер і збережені дані', async () => {
    const real = service();
    let broken = false;
    const flaky: AnalyticsService = {
      ...real,
      summary: (p) => (broken ? Promise.reject(new Error('NETWORK')) : real.summary(p)),
      salesTrend: (f, t) => (broken ? Promise.reject(new Error('NETWORK')) : real.salesTrend(f, t)),
    };
    const user = userEvent.setup();
    await wrap(<AnalyticsScreen service={flaky} now={now} />);
    await screen.findByText('12 300,00 ₴');
    broken = true;
    await user.press(screen.getByRole('button', { name: 'Оновити' }));
    expect(await screen.findByText('Не вдалося оновити дані. Показуємо збережені о 20:05.')).toBeOnTheScreen();
    expect(screen.getByText('12 300,00 ₴')).toBeOnTheScreen();
    expect(screen.queryByText(/^Оновлено/)).toBeNull();
  });

  it('облік залишків: три рядки з сьогоднішніми цифрами відкривають свої екрани', async () => {
    const onOpen = jest.fn();
    const user = userEvent.setup();
    await wrap(<AnalyticsScreen service={service()} now={now} onOpen={onOpen} />);
    expect(await screen.findByRole('button', { name: 'Журнал продажів, Сьогодні 4 продажі · 1 не забрали' })).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Звіт за зміну, Сьогодні не продано 4 шт · 200,00 ₴' })).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Експорт для бухгалтера, Таблиця продажів і непроданого для Excel' }));
    expect(onOpen).toHaveBeenCalledWith('export');
    await user.press(screen.getByRole('button', { name: /^Журнал продажів/ }));
    expect(onOpen).toHaveBeenCalledWith('sales');
  });

  it('сьогоднішні цифри не завантажились — загальні підписи', async () => {
    const real = service();
    const offline: AnalyticsService = { ...real, shiftReport: () => Promise.reject(new Error('NETWORK')) };
    await wrap(<AnalyticsScreen service={offline} now={now} onOpen={jest.fn()} />);
    expect(await screen.findByRole('button', { name: 'Журнал продажів, Кожен продаж і чи його видано' })).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Звіт за зміну, Опубліковано, продано й не продано за день' })).toBeOnTheScreen();
  });

  it('немає звʼязку з першого разу — повтор', async () => {
    await wrap(<AnalyticsScreen service={service({ fail: true })} now={now} />);
    expect(await screen.findByRole('button', { name: 'Спробувати ще раз' })).toBeOnTheScreen();
  });
});
