import { useState, type ComponentProps, type ReactNode } from 'react';
import { StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { TextInput } from 'react-native-paper';
import { useTheme } from '../../theme';
import { Icon, type IconName } from '../icons/Icon';
import { FieldHint } from './FieldHint';

type PaperProps = ComponentProps<typeof TextInput>;

/**
 * Поле дизайн-системи «Text Field» (правка Марії): Outlined, заокруглення 12, обведення 1 — і у фокусі теж,
 * без іконки видалення. Підкладка підпису — кольору тла під полем (`background`: картка чи екран).
 * `error` — текст помилки: червоне обведення, іконка помилки праворуч і текст під полем (`FieldHint`).
 * `hint` — підказка під полем, коли помилки немає. Без тексту під полем нічого не лишається.
 * Вимкнене поле має видиме обведення в обох темах (Paper у темній темі його ховає).
 * `trailingIcon` — декоративна іконка праворуч (шеврон поля-вибору). Вона й іконка помилки — не кнопки,
 * тож поле можна класти всередину натискного елемента (у вебі не буде «кнопки в кнопці»).
 * `right` — лише для справжньої дії в полі (показати пароль).
 * Підпис, що не вміщується в один рядок поля (великий системний шрифт, вузьке поле), стоїть над полем і
 * переноситься, а не обрізається «…» (рішення Марії, 2026-12-29): Paper тримає свій підпис в одному рядку.
 */
export function TextField({
  label,
  error,
  hint,
  background = 'card',
  right,
  trailingIcon,
  disabled,
  hintTestID,
  containerStyle,
  ...rest
}: Omit<PaperProps, 'mode' | 'error' | 'label' | 'right' | 'outlineStyle' | 'theme'> & {
  label: string;
  error?: string | null;
  hint?: string | null;
  background?: 'card' | 'screen' | 'surface';
  right?: ReactNode;
  trailingIcon?: IconName;
  hintTestID?: string;
  containerStyle?: StyleProp<ViewStyle>;
}) {
  const t = useTheme();
  const c = t.colors;
  const bg = c[background];
  // Справжня дія в полі (показати пароль) лишається й при помилці; тоді помилку показує обведення й текст.
  const overlay: IconName | undefined = right ? undefined : error ? 'error' : trailingIcon;
  // Підпис, який не вмістився в рядок поля (міряємо невидимою копією тим самим шрифтом, що й у полі).
  const [longLabel, setLongLabel] = useState<string | null>(null);
  const above = longLabel === label;
  return (
    <View style={containerStyle}>
      {above ? (
        <Text testID="text-field-label" style={[t.type.bodySmall, { color: error ? c.error : c.onSurfaceVariant, marginBottom: t.space.xs }]}>
          {label}
        </Text>
      ) : null}
      <View>
        {above ? null : (
          <Text
            testID="text-field-label-measure"
            accessible={false}
            importantForAccessibility="no-hide-descendants"
            accessibilityElementsHidden
            pointerEvents="none"
            style={[t.type.bodyLarge, styles.measure, { left: t.space.lg, right: overlay || right ? t.size.touchMin : t.space.lg }]}
            onTextLayout={(e) => {
              if (e.nativeEvent.lines.length > 1) setLongLabel(label);
            }}
          >
            {label}
          </Text>
        )}
        <TextInput
          accessibilityLabel={label}
          {...rest}
          mode="outlined"
          label={above ? undefined : label}
          disabled={disabled}
          error={Boolean(error)}
          right={right}
          contentStyle={overlay ? { paddingRight: t.size.touchMin } : undefined}
          outlineColor={c.outline}
          outlineStyle={[{ borderRadius: t.radius.md, borderWidth: 1 }, disabled ? { borderColor: c.outlineVariant } : null]}
          style={[{ backgroundColor: bg }, rest.style]}
        />
        {overlay ? (
          // Над обведенням (воно починається на 6 нижче краю через підпис), по центру висоти.
          <View pointerEvents="none" style={[styles.overlay, { right: t.space.md }]}>
            <Icon name={overlay} color={error ? c.error : c.onSurfaceVariant} />
          </View>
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
  overlay: { position: 'absolute', top: 6, bottom: 0, justifyContent: 'center' },
  measure: { position: 'absolute', top: 0, opacity: 0 },
});
