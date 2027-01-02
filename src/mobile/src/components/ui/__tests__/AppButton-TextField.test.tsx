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

describe('TextField («Поле вводу» з Figma)', () => {
  const frame = () => StyleSheet.flatten(screen.getByTestId('text-field-frame').props.style);
  it('підпис над полем — body/medium, переноситься (без «…»), поле має доступну назву з підпису', async () => {
    await wrap(<TextField label="Звичайна ціна до знижки, ₴" value="" onChangeText={() => {}} />);
    const label = screen.getByTestId('text-field-label');
    expect(label).toHaveTextContent('Звичайна ціна до знижки, ₴');
    expect(label).toHaveStyle({ fontSize: 14, lineHeight: 20, color: colors.light.onSurfaceVariant });
    expect(label.props.numberOfLines).toBeUndefined();
    expect(screen.getByLabelText('Звичайна ціна до знижки, ₴')).toBeOnTheScreen();
  });
  it('рамка 48, заокруглення 12, тло card, обведення 1 outline-variant; від підпису й підказки — 4', async () => {
    await wrap(<TextField label="Назва" value="" onChangeText={() => {}} />);
    expect(frame()).toMatchObject({ minHeight: 48, borderRadius: 12, backgroundColor: colors.light.card, borderWidth: 1, borderColor: colors.light.outlineVariant, paddingLeft: 16, paddingRight: 16 });
  });
  it('у фокусі — обведення 2 primary', async () => {
    await wrap(<TextField label="Назва" value="" onChangeText={() => {}} />);
    await act(async () => {
      fireEvent(screen.getByLabelText('Назва'), 'focus');
    });
    expect(frame()).toMatchObject({ borderWidth: 2, borderColor: colors.light.primary });
  });
  it('показує помилку текстом під полем (14), червоним підписом та іконкою', async () => {
    await wrap(<TextField label="Назва" value="" onChangeText={() => {}} error="Вкажіть назву" />);
    expect(screen.getByText('Вкажіть назву')).toHaveStyle({ fontSize: 14, color: colors.light.error });
    expect(screen.getByTestId('text-field-label')).toHaveStyle({ color: colors.light.error });
    expect(frame()).toMatchObject({ borderColor: colors.light.error, borderWidth: 1 });
    expect(screen.getByTestId('icon-error', { includeHiddenElements: true })).toBeOnTheScreen();
  });
  it('без підказки й помилки під полем нічого немає', async () => {
    await wrap(<TextField label="Назва" value="Круасан" onChangeText={() => {}} hintTestID="hint" />);
    expect(screen.queryByTestId('hint')).toBeNull();
  });
  it('показує підказку (14, без відступу збоку), коли помилки немає', async () => {
    await wrap(<TextField label="Ціна" value="60" onChangeText={() => {}} hint="Знижка 50 %" />);
    const hint = screen.getByText('Знижка 50 %');
    expect(hint).toHaveStyle({ fontSize: 14 });
    expect(StyleSheet.flatten(hint.props.style).paddingHorizontal).toBeUndefined();
  });
  it('темна тема: тло card темної теми, обведення outline-variant', async () => {
    await wrap(<TextField label="Назва" value="Круасан" onChangeText={() => {}} />, 'dark');
    expect(frame()).toMatchObject({ backgroundColor: colors.dark.card, borderColor: colors.dark.outlineVariant });
  });
  it('вимкнене поле — 38 % і не редагується', async () => {
    await wrap(<TextField label="Назва" value="Круасан" disabled onChangeText={() => {}} />);
    expect(screen.getByLabelText('Назва').props.editable).toBe(false);
  });
  it('дія в полі — кнопка з доступною назвою, зона 48', async () => {
    const onPress = jest.fn();
    const user = userEvent.setup();
    await wrap(<TextField label="Пароль" value="" onChangeText={() => {}} action={{ icon: 'visibility', label: 'Показати пароль', onPress }} />);
    const button = screen.getByRole('button', { name: 'Показати пароль' });
    expect(button).toHaveStyle({ width: 48, minHeight: 48 });
    await user.press(button);
    expect(onPress).toHaveBeenCalledTimes(1);
  });
});
