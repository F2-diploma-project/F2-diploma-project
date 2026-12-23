import { render, screen, userEvent } from '@testing-library/react-native';
import { ThemeProvider } from '../../../theme';
import { SelectRow } from '../SelectRow';

jest.mock('react-native/Libraries/Utilities/useColorScheme', () => ({ __esModule: true, default: () => 'light' }));

describe('SelectRow («Рядок вибору», рішення Марії 2026-12-22)', () => {
  it('не обраний: checkbox без стану, коло з обведенням; натискання — по всьому рядку', async () => {
    const onPress = jest.fn();
    const user = userEvent.setup();
    await render(<ThemeProvider><SelectRow title="Круасан з мигдалем" trailing="95 ₴" photo={null} selected={false} onPress={onPress} /></ThemeProvider>);
    const row = screen.getByRole('checkbox', { name: 'Круасан з мигдалем, 95 ₴' });
    expect(row).not.toBeChecked();
    expect(screen.getByTestId('select-mark-off')).toBeOnTheScreen();
    await user.press(screen.getByText('Круасан з мигдалем'));
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it('обраний: стан checked і заповнене коло з галочкою', async () => {
    await render(<ThemeProvider><SelectRow title="Багет житній" trailing="48 ₴" selected onPress={jest.fn()} /></ThemeProvider>);
    expect(screen.getByRole('checkbox', { name: 'Багет житній, 48 ₴' })).toBeChecked();
    expect(screen.getByTestId('select-mark-on')).toBeOnTheScreen();
  });
});
