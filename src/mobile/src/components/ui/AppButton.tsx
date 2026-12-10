import type { StyleProp, ViewStyle } from 'react-native';
import { Button } from 'react-native-paper';
import { useTheme } from '../../theme';
import { Icon, type IconName } from '../icons/Icon';

export type AppButtonVariant = 'filled' | 'outlined' | 'text' | 'tonal';

const MODE = { filled: 'contained', outlined: 'outlined', text: 'text', tonal: 'contained-tonal' } as const;

/**
 * Кнопка дизайн-системи «Button» (Filled / Outlined / Text / Tonal).
 * `size`: `large` — 56, головна дія екрана; `medium` — 48, дія в картці чи порожньому стані.
 * Підпис — label/large з бічними відступами 16, іконка 20, форма — пігулка, обведення Outlined — токен `outline`.
 * `color` — інший колір підпису й обведення (небезпечна дія — `error`, кнопка на темному тлі камери).
 */
export function AppButton({
  label,
  onPress,
  variant = 'filled',
  size = 'large',
  icon,
  loading = false,
  disabled = false,
  color,
  accessibilityLabel,
  testID,
  style,
}: {
  label: string;
  onPress: () => void;
  variant?: AppButtonVariant;
  size?: 'large' | 'medium';
  icon?: IconName;
  loading?: boolean;
  disabled?: boolean;
  color?: string;
  accessibilityLabel?: string;
  testID?: string;
  style?: StyleProp<ViewStyle>;
}) {
  const t = useTheme();
  const c = t.colors;
  const outline = variant === 'outlined' ? { borderColor: disabled ? c.outlineVariant : (color ?? c.outline) } : null;
  return (
    <Button
      testID={testID}
      mode={MODE[variant]}
      onPress={onPress}
      loading={loading}
      disabled={disabled}
      textColor={color}
      accessibilityLabel={accessibilityLabel ?? label}
      icon={icon ? ({ color: fg }) => <Icon name={icon} color={fg} size={t.size.iconSm} /> : undefined}
      style={[{ borderRadius: t.radius.full }, outline, style]}
      contentStyle={{ height: size === 'large' ? t.size.buttonHeight : t.size.touchMin }}
      // Бічні відступи підпису — 16 для всіх кнопок (M3: 16–24), щоб дві кнопки в ряд уміщали довгі підписи («Зберегти чернетку»).
      labelStyle={[t.type.labelLarge, { marginHorizontal: t.space.lg }]}
    >
      {label}
    </Button>
  );
}
