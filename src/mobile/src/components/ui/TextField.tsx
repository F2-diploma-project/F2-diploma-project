import type { ComponentProps, ReactNode } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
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
  return (
    <View style={containerStyle}>
      <View>
        <TextInput
          accessibilityLabel={label}
          {...rest}
          mode="outlined"
          label={label}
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
});
