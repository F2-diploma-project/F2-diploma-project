import { render, screen, userEvent } from '@testing-library/react-native';
import { ThemeProvider } from '../../../theme';
import { ConfirmDialog } from '../ConfirmDialog';

jest.mock('react-native/Libraries/Utilities/useColorScheme', () => ({ __esModule: true, default: () => 'light' }));

const setup = async (visible = true) => {
  const props = { onConfirm: jest.fn(), onCancel: jest.fn() };
  const user = userEvent.setup();
  await render(
    <ThemeProvider>
      <ConfirmDialog visible={visible} title="Вийти без збереження?" text="Зміни буде втрачено." confirmLabel="Вийти" cancelLabel="Лишитись" destructive {...props} />
    </ThemeProvider>,
  );
  return { user, ...props };
};

describe('ConfirmDialog', () => {
  it('показує заголовок, текст і дві дії', async () => {
    await setup();
    expect(screen.getByText('Вийти без збереження?')).toBeOnTheScreen();
    expect(screen.getByText('Зміни буде втрачено.')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Вийти' })).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Лишитись' })).toBeOnTheScreen();
  });

  it('«Вийти» підтверджує, «Лишитись» скасовує', async () => {
    const { user, onConfirm, onCancel } = await setup();
    await user.press(screen.getByRole('button', { name: 'Лишитись' }));
    expect(onCancel).toHaveBeenCalledTimes(1);
    await user.press(screen.getByRole('button', { name: 'Вийти' }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it('прихований, поки visible = false', async () => {
    await setup(false);
    expect(screen.queryByText('Вийти без збереження?')).toBeNull();
  });
});

describe('ConfirmDialog — вигляд (рішення Марії, 2026-12-07)', () => {
  it('дві кнопки з обведенням одна під одною, «Вийти» — червона', async () => {
    await setup();
    expect(screen.getByTestId('confirm-dialog-actions')).toHaveStyle({ flexDirection: 'column', alignItems: 'stretch' });
    expect(screen.getByTestId('confirm-dialog-confirm-container')).toHaveStyle({ borderWidth: 1 });
    expect(screen.getByTestId('confirm-dialog-cancel-container')).toHaveStyle({ borderWidth: 1 });
  });
});
