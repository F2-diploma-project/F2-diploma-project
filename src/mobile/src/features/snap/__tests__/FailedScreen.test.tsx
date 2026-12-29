import { render, screen, userEvent } from '@testing-library/react-native';
import { ThemeProvider } from '../../../theme';
import { IMAGE_PROBLEM_TEXT } from '../../../data/recognition';
import { FailedScreen } from '../FailedScreen';

jest.mock('react-native/Libraries/Utilities/useColorScheme', () => ({ __esModule: true, default: () => 'light' }));

describe('Не вдалося розпізнати', () => {
  it('пояснює причину за кодом і пропонує дії', async () => {
    const props = { onRetry: jest.fn(), onManual: jest.fn(), onClose: jest.fn() };
    const user = userEvent.setup();
    await render(<ThemeProvider><FailedScreen code="EMPTY_RESULT" {...props} /></ThemeProvider>);
    expect(screen.getByText(/На фото не видно позицій/)).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Сфотографувати ще раз' }));
    await user.press(screen.getByRole('button', { name: 'Додати лот вручну' }));
    expect(props.onRetry).toHaveBeenCalled();
    expect(props.onManual).toHaveBeenCalled();
  });

  it('невідомий код — загальне пояснення', async () => {
    await render(<ThemeProvider><FailedScreen code="SCHEMA_INVALID" onRetry={jest.fn()} onManual={jest.fn()} onClose={jest.fn()} /></ThemeProvider>);
    expect(screen.getByText(/Не вдалося розпізнати фото/)).toBeOnTheScreen();
  });

  it('DAILY_LIMIT_REACHED: текст про ліміт і одна кнопка «Додати лот вручну» (рішення Марії, 2026-12-11)', async () => {
    const onManual = jest.fn();
    const user = userEvent.setup();
    await render(<ThemeProvider><FailedScreen code="DAILY_LIMIT_REACHED" onRetry={jest.fn()} onManual={onManual} onClose={jest.fn()} /></ThemeProvider>);
    expect(screen.getByText('Ліміт розпізнавань на сьогодні вичерпано. Створіть чернетку вручну.')).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Сфотографувати ще раз' })).toBeNull();
    await user.press(screen.getByRole('button', { name: 'Додати лот вручну' }));
    expect(onManual).toHaveBeenCalledTimes(1);
  });

  it('INVALID_IMAGE і IMAGE_TOO_LARGE беруть тексти з IMAGE_PROBLEM_TEXT', async () => {
    await render(<ThemeProvider><FailedScreen code="IMAGE_TOO_LARGE" onRetry={jest.fn()} onManual={jest.fn()} onClose={jest.fn()} /></ThemeProvider>);
    expect(screen.getByText(IMAGE_PROBLEM_TEXT.SIZE)).toBeOnTheScreen();
  });
});
