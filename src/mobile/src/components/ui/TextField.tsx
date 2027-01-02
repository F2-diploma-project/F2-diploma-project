import { useRef, useState, type ComponentRef } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View, type StyleProp, type TextInputProps, type ViewStyle } from 'react-native';
import { useTheme } from '../../theme';
import { Icon, type IconName } from '../icons/Icon';
import { FieldHint } from './FieldHint';

/** Справжня дія в полі — кнопка-іконка праворуч (показати пароль чи ключ). */
export interface FieldAction {
  icon: IconName;
  label: string;
  onPress: () => void;
}

/**
 * Компонент Figma «Поле вводу» (рішення Марії 2026-12-30, варіант В1): підпис над полем (body/medium 14,
 * `on-surface-variant`, при помилці — `error`), під ним рамка 48 із заокругленням 12, тло `card`, обведення 1
 * `outline-variant`, у фокусі — 2 `primary`, з помилкою — 1 `error`. Текст у полі — body/large, відступи 16.
 * Під полем — підказка чи помилка (`FieldHint`, 4 від рамки), лише коли є текст.
 * Підпис переноситься, а не обрізається «…» (рішення Марії, 2026-12-29). Натискання на підпис ставить курсор у поле.
 * `trailingIcon` — декоративна іконка праворуч (шеврон поля-вибору); вона й іконка помилки — не кнопки,
 * тож поле можна класти всередину натискного елемента. `action` — лише для справжньої дії (показати пароль).
 * Вимкнене поле — 38 % непрозорості, як у Figma.
 */
export function TextField({
  label,
  error,
  hint,
  action,
  trailingIcon,
  disabled,
  hintTestID,
  containerStyle,
  editable,
  onFocus,
  onBlur,
  ...rest
}: Omit<TextInputProps, 'style' | 'placeholderTextColor'> & {
  label: string;
  error?: string | null;
  hint?: string | null;
  action?: FieldAction;
  trailingIcon?: IconName;
  disabled?: boolean;
  hintTestID?: string;
  containerStyle?: StyleProp<ViewStyle>;
}) {
  const t = useTheme();
  const c = t.colors;
  const input = useRef<ComponentRef<typeof TextInput>>(null);
  const [focused, setFocused] = useState(false);
  const icon: IconName | undefined = action ? undefined : error ? 'error' : trailingIcon;
  const border = error ? { borderColor: c.error, borderWidth: 1 } : focused ? { borderColor: c.primary, borderWidth: 2 } : { borderColor: c.outlineVariant, borderWidth: 1 };
  // Рамка тримає однакові внутрішні межі: у фокусі обведення товще на 1, тож відступ менший на 1.
  const pad = t.space.lg - (border.borderWidth - 1);
  return (
    <View style={[{ gap: t.space.xs, opacity: disabled ? 0.38 : 1 }, containerStyle]}>
      <Text
        testID="text-field-label"
        accessible={false}
        importantForAccessibility="no"
        onPress={disabled ? undefined : () => input.current?.focus()}
        style={[t.type.bodyMedium, { color: error ? c.error : c.onSurfaceVariant }]}
      >
        {label}
      </Text>
      <View
        testID="text-field-frame"
        style={[styles.frame, border, { minHeight: t.size.touchMin, borderRadius: t.radius.md, backgroundColor: c.card, paddingLeft: pad, paddingRight: action ? 0 : pad, gap: t.space.sm }]}
      >
        <TextInput
          ref={input}
          accessibilityLabel={label}
          {...rest}
          editable={disabled ? false : editable}
          accessibilityState={{ disabled: Boolean(disabled) }}
          onFocus={(e) => {
            setFocused(true);
            onFocus?.(e);
          }}
          onBlur={(e) => {
            setFocused(false);
            onBlur?.(e);
          }}
          placeholderTextColor={c.onSurfaceVariant}
          selectionColor={c.primary}
          cursorColor={c.primary}
          style={[t.type.bodyLarge, styles.input, { color: c.onSurface, paddingVertical: t.space.md }]}
        />
        {icon ? (
          <View pointerEvents="none">
            <Icon name={icon} color={error ? c.error : c.onSurfaceVariant} />
          </View>
        ) : null}
        {action ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={action.label}
            disabled={disabled}
            onPress={action.onPress}
            style={[styles.action, { width: t.size.touchMin, minHeight: t.size.touchMin }]}
          >
            <Icon name={action.icon} color={c.onSurfaceVariant} />
          </Pressable>
        ) : null}
      </View>
      {error ? (
        <FieldHint testID={hintTestID} type="error">
          {error}
        </FieldHint>
      ) : (
        <FieldHint testID={hintTestID}>{hint}</FieldHint>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  frame: { flexDirection: 'row', alignItems: 'center' },
  input: { flex: 1, margin: 0 },
  action: { alignItems: 'center', justifyContent: 'center' },
});
