import { act, fireEvent, render, screen, userEvent } from '@testing-library/react-native';
import type { ReactElement } from 'react';
import { StyleSheet } from 'react-native';
import { ThemeProvider } from '../../../theme';
import { colors } from '../../../theme/tokens';
import { AppButton } from '../AppButton';
import { ButtonRow } from '../ButtonRow';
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
  it('головна дія — 56, дія в картці — 48 (не нижчі; довгий підпис робить кнопку вищою)', async () => {
    await wrap(
      <>
        <AppButton testID="big" label="Опублікувати" onPress={() => {}} />
        <AppButton testID="small" size="medium" variant="outlined" label="Додати" onPress={() => {}} />
      </>,
    );
    expect(screen.getByTestId('big-content')).toHaveStyle({ minHeight: 56 });
    expect(screen.getByTestId('small-content')).toHaveStyle({ minHeight: 48 });
  });
  it('іконка — з дизайн-системи, 20', async () => {
    await wrap(<AppButton label="Додати касира" icon="add" onPress={() => {}} />);
    const icon = screen.getByTestId('icon-add', { includeHiddenElements: true });
    expect(StyleSheet.flatten(icon.props.style)).toMatchObject({ width: 20, height: 20 });
  });
  it.each([
    ['filled', 16],
    ['outlined', 16],
    ['tonal', 16],
    ['text', 12],
  ] as const)('%s з іконкою: між іконкою й підписом 8, відступи за Material 3', async (variant, paddingLeft) => {
    await wrap(<AppButton testID="b" variant={variant} label="Ввести код вручну" icon="keyboard" onPress={() => {}} />);
    expect(screen.getByTestId('b-content')).toHaveStyle({ gap: 8, paddingLeft, paddingRight: 16 });
  });
  it('без іконки — відступи підпису 16 з обох боків', async () => {
    await wrap(<AppButton testID="b" label="Зберегти" onPress={() => {}} />);
    expect(screen.getByTestId('b-content')).toHaveStyle({ paddingLeft: 16, paddingRight: 16 });
  });
  it('підпис переноситься, а не обрізається «…» (рішення Марії, 2026-12-29)', async () => {
    await wrap(<AppButton label="Зберегти чернетку й повернутися до списку лотів" onPress={() => {}} />);
    const text = screen.getByText('Зберегти чернетку й повернутися до списку лотів');
    expect(text.props.numberOfLines).toBeUndefined();
    expect(text.props.ellipsizeMode).toBeUndefined();
  });
  it('Outlined має обведення кольору outline', async () => {
    await wrap(<AppButton testID="o" variant="outlined" label="Скасувати" onPress={() => {}} />);
    expect(screen.getByTestId('o-container')).toHaveStyle({ borderColor: colors.light.outline, borderWidth: 1 });
  });
  it('небезпечна заповнена: тло error, підпис on-error', async () => {
    await wrap(<AppButton testID="d" danger label="Видалити" onPress={() => {}} />);
    expect(screen.getByTestId('d-container')).toHaveStyle({ backgroundColor: colors.light.error });
    expect(screen.getByText('Видалити')).toHaveStyle({ color: colors.light.onError });
  });
  it('під час завантаження не натискається й показує індикатор', async () => {
    const onPress = jest.fn();
    const user = userEvent.setup();
    await wrap(<AppButton label="Зберегти" loading onPress={onPress} />);
    await user.press(screen.getByRole('button', { name: 'Зберегти' }));
    expect(onPress).not.toHaveBeenCalled();
    expect(screen.getByLabelText('Завантажуємо')).toBeOnTheScreen();
  });
  it('вимкнена кнопка не натискається', async () => {
    const onPress = jest.fn();
    const user = userEvent.setup();
    await wrap(<AppButton label="Зберегти" disabled onPress={onPress} />);
    await user.press(screen.getByRole('button', { name: 'Зберегти' }));
    expect(onPress).not.toHaveBeenCalled();
  });
});

describe('ButtonRow', () => {
  it('дві кнопки поруч однакової ширини; якщо підпис не вміщується в рядок — одна під одною', async () => {
    await wrap(
      <ButtonRow>
        <AppButton variant="outlined" label="Зберегти чернетку" onPress={() => {}} />
        <AppButton label="Опублікувати" onPress={() => {}} />
      </ButtonRow>,
    );
    expect(screen.getByTestId('button-row')).toHaveStyle({ flexDirection: 'row', gap: 12 });
    await act(async () => {
      fireEvent(screen.getByText('Зберегти чернетку'), 'textLayout', { nativeEvent: { lines: [{}, {}] } });
    });
    expect(screen.getByTestId('button-row')).toHaveStyle({ flexDirection: 'column' });
  });
  it('підпис в один рядок — кнопки лишаються поруч', async () => {
    await wrap(
      <ButtonRow>
        <AppButton variant="outlined" label="Готово" onPress={() => {}} />
        <AppButton label="Опублікувати всі" onPress={() => {}} />
      </ButtonRow>,
    );
    await act(async () => {
      fireEvent(screen.getByText('Готово'), 'textLayout', { nativeEvent: { lines: [{}] } });
    });
    expect(screen.getByTestId('button-row')).toHaveStyle({ flexDirection: 'row' });
  });
});

describe('TextField', () => {
  it('підпис, що не вміщується в рядок поля, стоїть над полем і переноситься (без «…»)', async () => {
    await wrap(<TextField label="Звичайна ціна до знижки, ₴" value="" onChangeText={() => {}} />);
    expect(screen.queryByTestId('text-field-label')).toBeNull();
    await act(async () => {
      fireEvent(screen.getByTestId('text-field-label-measure', { includeHiddenElements: true }), 'textLayout', { nativeEvent: { lines: [{}, {}] } });
    });
    const label = screen.getByTestId('text-field-label');
    expect(label).toHaveTextContent('Звичайна ціна до знижки, ₴');
    expect(label.props.numberOfLines).toBeUndefined();
    expect(screen.getByLabelText('Звичайна ціна до знижки, ₴')).toBeOnTheScreen();
  });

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
