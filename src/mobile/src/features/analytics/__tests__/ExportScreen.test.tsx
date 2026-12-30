import { render, screen, userEvent, within } from '@testing-library/react-native';
import type { ReactElement } from 'react';
import { createMockBackend } from '../../../data/mockStore';
import { ThemeProvider } from '../../../theme';
import { ExportScreen } from '../ExportScreen';

jest.mock('react-native/Libraries/Utilities/useColorScheme', () => ({ __esModule: true, default: () => 'light' }));
jest.mock('expo-file-system', () => ({ File: jest.fn(), Paths: {} }));
jest.mock('expo-sharing', () => ({ shareAsync: jest.fn() }));

const wrap = (ui: ReactElement) => render(<ThemeProvider>{ui}</ThemeProvider>);
// Понеділок, 21 грудня 2026 року, 20:05.
const now = () => new Date('2026-12-21T20:05:00');
const service = (opts: Parameters<typeof createMockBackend>[0] = {}) => createMockBackend({ delayMs: 0, now, ...opts }).analytics;

describe('Експорт для бухгалтера', () => {
  it('тестовий файл підписує залишок «Не продано», як сервер (словник термінів)', async () => {
    const csv = await service().exportCsv('2026-12-15', '2026-12-21');
    expect(csv).toContain(';Не продано;');
    expect(csv).not.toContain('Списання');
  });

  it('7 днів: таблиця з усіма колонками й рядками файла', async () => {
    await wrap(<ExportScreen service={service()} now={now} onBack={jest.fn()} share={jest.fn()} />);
    expect(await screen.findByText('15–21 грудня · 29 рядків')).toBeOnTheScreen();
    expect(screen.getByText('Продажі й непродане')).toBeOnTheScreen();
    const head = screen.getByTestId('table-head');
    for (const col of ['Дата', 'Час', 'Тип', 'Позиція', 'Кількість', 'Ціна, ₴', 'Сума, ₴', 'Видано']) expect(within(head).getByText(col)).toBeOnTheScreen();
    expect(screen.getAllByTestId('table-row')).toHaveLength(29);
    // П11: дати як у застосунку, а не «2026-12-21»; праворуч — затінення, що таблиця гортається
    expect(within(screen.getAllByTestId('table-row')[0]).getByText(/^\d{1,2} груд\.$/)).toBeOnTheScreen();
    expect(screen.queryByText(/^2026-12-/)).toBeNull();
    expect(screen.getByTestId('table-fade')).toBeOnTheScreen();
    // П25: лише стрілка «Назад»
    expect(screen.queryByRole('button', { name: 'Закрити' })).toBeNull();
  });

  it('період «Вчора» (П11)', async () => {
    const user = userEvent.setup();
    await wrap(<ExportScreen service={service()} now={now} onBack={jest.fn()} share={jest.fn()} />);
    await screen.findByText('15–21 грудня · 29 рядків');
    await user.press(screen.getByRole('tab', { name: 'Вчора' }));
    expect(await screen.findByText(/^20 грудня · \d+ рядк/)).toBeOnTheScreen();
  });

  it('«Поділитися файлом» віддає той самий файл з назвою за період', async () => {
    const share = jest.fn().mockResolvedValue(undefined);
    const user = userEvent.setup();
    await wrap(<ExportScreen service={service()} now={now} onBack={jest.fn()} share={share} />);
    await screen.findAllByTestId('table-row');
    await user.press(screen.getByRole('button', { name: 'Поділитися файлом' }));
    expect(share).toHaveBeenCalledWith('sales-2026-12-15-2026-12-21.csv', expect.stringContaining('Дата;Час;Тип;Позиція'));
  });

  it('не вдалося поділитися — банер, файл лишається', async () => {
    const user = userEvent.setup();
    await wrap(<ExportScreen service={service()} now={now} onBack={jest.fn()} share={jest.fn().mockRejectedValue(new Error('x'))} />);
    await screen.findAllByTestId('table-row');
    await user.press(screen.getByRole('button', { name: 'Поділитися файлом' }));
    expect(await screen.findByText('Не вдалося поділитися файлом. Спробуйте ще раз.')).toBeOnTheScreen();
  });

  it('немає продажів — порожній стан без кнопки', async () => {
    await wrap(<ExportScreen service={service({ sales: 'none' })} now={now} onBack={jest.fn()} share={jest.fn()} />);
    expect(await screen.findByRole('header', { name: 'Немає що вивантажити' })).toBeOnTheScreen();
    expect(screen.getByText('За цей період немає ні продажів, ні непроданого.')).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Поділитися файлом' })).toBeNull();
  });
});
