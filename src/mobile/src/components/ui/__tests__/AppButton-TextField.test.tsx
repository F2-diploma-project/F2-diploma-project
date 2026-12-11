import { render, screen, userEvent } from '@testing-library/react-native';
import type { ReactElement } from 'react';
import { StyleSheet } from 'react-native';
import { ThemeProvider } from '../../../theme';
import { colors } from '../../../theme/tokens';
import { AppButton } from '../AppButton';
import { TextField } from '../TextField';

jest.mock('react-native/Libraries/Utilities/useColorScheme', () => ({ __esModule: true, default: () => 'light' }));
const wrap = (ui: ReactElement, initialPreference: 'light' | 'dark' = 'light') => render(<ThemeProvider initialPreference={initialPreference}>{ui}</ThemeProvider>);

describe('AppButton', () => {
  it('натискається, має роль кнопки й доступну назву з підпису', async () => {
    const onPress = jest.fn();
    const user = userEvent.setup();
    await wrap(<AppButton label="Зберегти" onPress={onPress} />);
    await user.press(screen.getByRole('button', { name: 'Зберегти' }));
    expect(onPress).toHaveBeenCalledTimes(1);
  });
  it('головна дія — 56, дія в картці — 48', async () => {
    await wrap(
      <>
        <AppButton testID="big" label="Опублікувати" onPress={() => {}} />
        <AppButton testID="small" size="medium" variant="outlined" label="Додати" onPress={() => {}} />
      </>,
    );
    expect(screen.getByTestId('big').children[0]).toHaveStyle({ height: 56 });
    expect(screen.getByTestId('small').children[0]).toHaveStyle({ height: 48 });
  });
  it('іконка — з дизайн-системи, 20', async () => {
    await wrap(<AppButton label="Додати касира" icon="add" onPress={() => {}} />);
    const icon = screen.getByTestId('icon-add', { includeHiddenElements: true });
    expect(StyleSheet.flatten(icon.props.style)).toMatchObject({ width: 20, height: 20 });
  });
  // Paper зсуває іконку на 16 до підпису (у Text — на 8), тож проміжок іконка → підпис = лівий відступ підпису мінус цей зсув; за M3 — 8.
  it.each([
    ['filled', 24],
    ['outlined', 24],
    ['tonal', 24],
    ['text', 16],
  ] as const)('%s з іконкою: між іконкою й підписом 8', async (variant, marginLeft) => {
    await wrap(<AppButton variant={variant} label="Ввести код вручну" icon="keyboard" onPress={() => {}} />);
    expect(StyleSheet.flatten(screen.getByText('Ввести код вручну').props.style)).toMatchObject({ marginLeft, marginRight: 16 });
  });
  it('без іконки — відступи підпису 16 з обох боків', async () => {
    await wrap(<AppButton label="Зберегти" onPress={() => {}} />);
    expect(StyleSheet.flatten(screen.getByText('Зберегти').props.style)).toMatchObject({ marginLeft: 16, marginRight: 16 });
  });
  it('Outlined має обведення кольору outline', async () => {
    await wrap(<AppButton testID="o" variant="outlined" label="Скасувати" onPress={() => {}} />);
    expect(screen.getByTestId('o-container')).toHaveStyle({ borderColor: colors.light.outline });
  });
  it('вимкнена кнопка не натискається', async () => {
    const onPress = jest.fn();
    const user = userEvent.setup();
    await wrap(<AppButton label="Зберегти" disabled onPress={onPress} />);
    await user.press(screen.getByRole('button', { name: 'Зберегти' }));
    expect(onPress).not.toHaveBeenCalled();
  });
});

describe('TextField', () => {
  it('показує помилку текстом під полем та іконкою', async () => {
    await wrap(<TextField label="Назва" value="" onChangeText={() => {}} error="Вкажіть назву" />);
    expect(screen.getByText('Вкажіть назву')).toBeOnTheScreen();
    expect(screen.getByTestId('icon-error', { includeHiddenElements: true })).toBeOnTheScreen();
  });
  it('без підказки й помилки під полем нічого немає', async () => {
    await wrap(<TextField label="Назва" value="Круасан" onChangeText={() => {}} hintTestID="hint" />);
    expect(screen.queryByTestId('hint')).toBeNull();
  });
  it('показує підказку, коли помилки немає', async () => {
    await wrap(<TextField label="Ціна" value="60" onChangeText={() => {}} hint="Знижка 50 %" />);
    expect(screen.getByText('Знижка 50 %')).toBeOnTheScreen();
  });
  it('обведення 1 і заокруглення 12', async () => {
    await wrap(<TextField label="Назва" value="" onChangeText={() => {}} />);
    expect(StyleSheet.flatten(screen.getByTestId('text-input-outline', { includeHiddenElements: true }).props.style)).toMatchObject({ borderWidth: 1, borderRadius: 12 });
  });
  it('вимкнене поле в темній темі має видиме обведення', async () => {
    await wrap(<TextField label="Назва" value="Круасан" disabled onChangeText={() => {}} />, 'dark');
    const style = StyleSheet.flatten(screen.getByTestId('text-input-outline', { includeHiddenElements: true }).props.style);
    expect(style.borderColor).toBe(colors.dark.outlineVariant);
    expect(style.borderWidth).toBe(1);
  });
  it('підкладка підпису — кольору тла', async () => {
    await wrap(<TextField label="Назва" value="" background="screen" onChangeText={() => {}} />);
    expect(StyleSheet.flatten(screen.getByTestId('text-input-outline', { includeHiddenElements: true }).props.style).backgroundColor).toBe(colors.light.screen);
  });
});
