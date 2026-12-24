import { Pressable, StyleSheet, View } from 'react-native';
import { useTheme } from '../../theme';
import { Icon } from '../icons/Icon';

/**
 * Перемикач Material 3 (як у Figma «Сповіщення», рішення Марії 2026-12-07) — замість системного перемикача iPhone:
 * той на iOS 26 малюється вище центру рядка й виглядає інакше, ніж у макеті.
 * Увімкнений: доріжка `primary`, біла кулька 24 з галочкою. Вимкнений: доріжка `surface-variant` з обведенням 2,
 * кулька 16 кольору `outline`. Зона натиску ≥ 48; у рядку стоїть по центру його висоти.
 */
export function Toggle({ value, onValueChange, disabled, accessibilityLabel }: {
  value: boolean;
  onValueChange: (next: boolean) => void;
  disabled?: boolean;
  accessibilityLabel: string;
}) {
  const t = useTheme();
  const c = t.colors;
  const thumb = value ? 24 : 16;
  return (
    <Pressable
      accessibilityRole="switch"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ checked: value, disabled: Boolean(disabled) }}
      onPress={() => onValueChange(!value)}
      disabled={disabled}
      hitSlop={8}
      style={[styles.hit, { minHeight: t.size.touchMin, minWidth: t.size.touchMin, opacity: disabled ? 0.38 : 1 }]}
    >
      <View
        testID="toggle-track"
        style={[
          styles.track,
          {
            borderRadius: t.radius.full,
            backgroundColor: value ? c.primary : c.surfaceVariant,
            borderWidth: 2,
            borderColor: value ? c.primary : c.outline,
            justifyContent: value ? 'flex-end' : 'flex-start',
            paddingHorizontal: value ? 2 : 6,
          },
        ]}
      >
        <View testID="toggle-thumb" style={[styles.thumb, { width: thumb, height: thumb, borderRadius: thumb / 2, backgroundColor: value ? c.onPrimary : c.outline }]}>
          {value ? (
            <View testID="toggle-check">
              <Icon name="check" color={c.onPrimaryContainer} size={t.size.iconChip} />
            </View>
          ) : null}
        </View>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  hit: { alignItems: 'center', justifyContent: 'center', alignSelf: 'center' },
  track: { width: 52, height: 32, flexDirection: 'row', alignItems: 'center' },
  thumb: { alignItems: 'center', justifyContent: 'center' },
});
