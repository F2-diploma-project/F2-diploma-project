import { StyleSheet } from 'react-native';
import { render, screen, userEvent } from '@testing-library/react-native';
import { ThemeProvider } from '../../../theme';
import { colors, radius, size, space, typeScale } from '../../../theme/tokens';
import { ConfirmDialog } from '../ConfirmDialog';

jest.mock('react-native/Libraries/Utilities/useColorScheme', () => ({ __esModule: true, default: () => 'light' }));

const setup = async (visible = true) => {
  const props = { onConfirm: jest.fn(), onCancel: jest.fn() };
  const user = userEvent.setup();
  await render(
    <ThemeProvider>
      <ConfirmDialog visible={visible} title="Вийти без збереження?" text="Зміни буде втрачено." confirmLabel="Вийти без збереження" cancelLabel="Лишитися" destructive {...props} />
    </ThemeProvider>,
  );
  return { user, ...props };
};

describe('ConfirmDialog', () => {
  it('показує заголовок, текст і дві дії', async () => {
    await setup();
    expect(screen.getByText('Вийти без збереження?')).toBeOnTheScreen();
    expect(screen.getByText('Зміни буде втрачено.')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Вийти без збереження' })).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Лишитися' })).toBeOnTheScreen();
  });

  it('«Вийти без збереження» підтверджує, «Лишитися» скасовує', async () => {
    const { user, onConfirm, onCancel } = await setup();
    await user.press(screen.getByRole('button', { name: 'Лишитися' }));
    expect(onCancel).toHaveBeenCalledTimes(1);
    await user.press(screen.getByRole('button', { name: 'Вийти без збереження' }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it('відступ зверху такий самий, як з боків і знизу (24), попри відступ, який додає Dialog', async () => {
    await setup();
    const card = StyleSheet.flatten(screen.getByTestId('confirm-dialog-card').props.style);
    expect(card.marginTop ?? 0).toBe(0);
    expect(card.paddingTop ?? card.paddingVertical ?? card.padding).toBe(space.xl);
    expect(card.paddingBottom ?? card.paddingVertical ?? card.padding).toBe(space.xl);
    expect(card.paddingLeft ?? card.paddingHorizontal ?? card.padding).toBe(space.xl);
  });

  it('проміжки як у Figma: плашка → заголовок 16, заголовок → текст 8, текст → кнопки 16 + 8', async () => {
    await setup();
    const card = StyleSheet.flatten(screen.getByTestId('confirm-dialog-card').props.style);
    expect(card.gap).toBe(space.lg);
    const texts = StyleSheet.flatten(screen.getByTestId('confirm-dialog-texts').props.style);
    expect(texts.gap).toBe(space.sm);
    const actions = StyleSheet.flatten(screen.getByTestId('confirm-dialog-actions').props.style);
    expect(actions.paddingTop).toBe(space.sm);
    expect(actions.gap).toBe(space.sm);
  });

  it('прихований, поки visible = false', async () => {
    await setup(false);
    expect(screen.queryByText('Вийти без збереження?')).toBeNull();
  });
});

describe('ConfirmDialog — вигляд (рішення Марії, 2026-12-18, Figma «Діалоги · порівняння»)', () => {
  it('біла картка з заокругленням 28 і плашкою іконки 48 по центру', async () => {
    await setup();
    expect(screen.getByTestId('confirm-dialog-card')).toHaveStyle({ backgroundColor: colors.light.card, borderRadius: radius.xl });
    expect(screen.getByTestId('confirm-dialog-icon')).toHaveStyle({ width: size.plateXl, height: size.plateXl, borderRadius: radius.md, backgroundColor: colors.light.errorContainer });
  });

  it('звичайна дія — бірюзова плашка іконки', async () => {
    await render(
      <ThemeProvider>
        <ConfirmDialog visible title="Вийти з результатів?" text="Ще 3 позиції не перевірені." icon="logout" confirmLabel="Вийти" onConfirm={jest.fn()} onCancel={jest.fn()} />
      </ThemeProvider>,
    );
    expect(screen.getByTestId('confirm-dialog-icon')).toHaveStyle({ backgroundColor: colors.light.primaryContainer });
  });

  it('заголовок і текст по центру; виділене слово — темніше й жирніше', async () => {
    await render(
      <ThemeProvider>
        <ConfirmDialog visible title="Вимкнути обліковий запис?" text="Олена Коваль не зможе увійти." emphasis="Олена Коваль" confirmLabel="Вимкнути" destructive onConfirm={jest.fn()} onCancel={jest.fn()} />
      </ThemeProvider>,
    );
    expect(screen.getByText('Вимкнути обліковий запис?')).toHaveStyle({ textAlign: 'center', color: colors.light.onSurface });
    expect(screen.getByText('Олена Коваль не зможе увійти.')).toHaveStyle({ textAlign: 'center', color: colors.light.onSurfaceVariant });
    expect(screen.getByText('Олена Коваль')).toHaveStyle({ color: colors.light.onSurface, fontFamily: typeScale.titleSmall.fontFamily });
  });

  it('головна дія — заповнена червона кнопка зверху, «Скасувати» — з обведенням під нею, обидві 48', async () => {
    await setup();
    expect(screen.getByTestId('confirm-dialog-actions')).toHaveStyle({ flexDirection: 'column', alignItems: 'stretch' });
    expect(screen.getByTestId('confirm-dialog-confirm-container')).toHaveStyle({ backgroundColor: colors.light.error });
    expect(screen.getByTestId('confirm-dialog-cancel-container')).toHaveStyle({ borderWidth: 1 });
  });
});
