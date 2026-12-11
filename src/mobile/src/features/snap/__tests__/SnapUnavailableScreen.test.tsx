import { render, screen, userEvent } from '@testing-library/react-native';
import { ThemeProvider } from '../../../theme';
import { SnapUnavailableScreen } from '../SnapUnavailableScreen';

jest.mock('react-native/Libraries/Utilities/useColorScheme', () => ({ __esModule: true, default: () => 'light' }));

describe('Snap & Sell у режимі сервера', () => {
  it('чесно каже, що розпізнавання немає, і веде до чернетки вручну', async () => {
    const props = { onClose: jest.fn(), onManual: jest.fn() };
    const user = userEvent.setup();
    await render(<ThemeProvider><SnapUnavailableScreen {...props} /></ThemeProvider>);
    expect(screen.getByText('Розпізнавання фото поки недоступне')).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Створити чернетку вручну' }));
    await user.press(screen.getByRole('button', { name: 'Закрити' }));
    expect(props.onManual).toHaveBeenCalled();
    expect(props.onClose).toHaveBeenCalled();
  });
});
