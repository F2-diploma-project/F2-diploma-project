import { useContext } from 'react';
import { StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { ActivityIndicator, TouchableRipple, useTheme as usePaperTheme } from 'react-native-paper';
import { useTheme } from '../../theme';
import { Icon, type IconName } from '../icons/Icon';
import { ButtonRowContext } from './ButtonRow';

export type AppButtonVariant = 'filled' | 'outlined' | 'text' | 'tonal';

/**
 * Кнопка дизайн-системи «Button» (Filled / Outlined / Text / Tonal).
 * `size`: `large` — 56, головна дія екрана; `medium` — 48, дія в картці чи порожньому стані.
 * Підпис — label/large з бічними відступами 16, іконка 20, між іконкою й текстом 8, форма — пігулка,
 * обведення Outlined — токен `outline`. Підпис переноситься на наступний рядок, а не обрізається «…»
 * (рішення Марії, 2026-12-29): кнопка тоді вища за 56/48. Тому власна розмітка, а не `Button` з Paper,
 * який завжди тримає підпис в одному рядку.
 * `color` — інший колір підпису й обведення (небезпечна дія — `error`, кнопка на темному тлі камери).
 * `danger` — заповнена кнопка небезпечної дії: тло `error`, підпис `on-error`.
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
  danger = false,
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
  danger?: boolean;
  accessibilityLabel?: string;
  testID?: string;
  style?: StyleProp<ViewStyle>;
}) {
  const t = useTheme();
  const c = t.colors;
  // Кольори вимкненого стану — ті самі, що Paper бере з теми (Material 3: onSurface 12 % / 38 %).
  const paper = usePaperTheme();
  const row = useContext(ButtonRowContext);
  const look = {
    filled: { bg: danger ? c.error : c.primary, fg: danger ? c.onError : c.onPrimary },
    tonal: { bg: c.secondaryContainer, fg: c.onSecondaryContainer },
    outlined: { bg: 'transparent', fg: c.primary },
    text: { bg: 'transparent', fg: c.primary },
  }[variant];
  const filledLike = variant === 'filled' || variant === 'tonal';
  const bg = disabled && filledLike ? paper.colors.surfaceDisabled : look.bg;
  const fg = disabled ? paper.colors.onSurfaceDisabled : danger && variant === 'filled' ? c.onError : (color ?? look.fg);
  const outline = variant === 'outlined' ? { borderWidth: 1, borderColor: disabled ? c.outlineVariant : (color ?? c.outline) } : null;
  const height = size === 'large' ? t.size.buttonHeight : t.size.touchMin;
  // Кнопка Text з іконкою — 12 ліворуч (Material 3), решта — 16 з обох боків.
  const left = icon && variant === 'text' ? t.space.md : t.space.lg;
  return (
    <View testID={testID ? `${testID}-container` : undefined} style={[{ borderRadius: t.radius.full, backgroundColor: bg }, outline, styles.clip, style]}>
      <TouchableRipple
        testID={testID}
        onPress={onPress}
        disabled={disabled || loading}
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel ?? label}
        accessibilityState={{ disabled: disabled || loading, busy: loading }}
        borderless
        style={{ borderRadius: t.radius.full }}
      >
        <View testID={testID ? `${testID}-content` : undefined} style={[styles.content, { minHeight: height, paddingLeft: left, paddingRight: t.space.lg, paddingVertical: t.space.xs, gap: t.space.sm }]}>
          {loading ? (
            <ActivityIndicator accessibilityLabel="Завантажуємо" size={t.size.iconSm} color={fg} />
          ) : icon ? (
            <Icon name={icon} color={fg} size={t.size.iconSm} />
          ) : null}
          <Text
            style={[t.type.labelLarge, styles.label, { color: fg }]}
            onTextLayout={(e) => {
              if (e.nativeEvent.lines.length > 1) row?.reportWrapped();
            }}
          >
            {label}
          </Text>
        </View>
      </TouchableRipple>
    </View>
  );
}

const styles = StyleSheet.create({
  clip: { overflow: 'hidden' },
  content: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center' },
  label: { textAlign: 'center', flexShrink: 1 },
});
