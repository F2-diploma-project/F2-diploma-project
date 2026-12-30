import { Pressable, StyleSheet, Text } from 'react-native';
import { size, space, useTheme } from '../../theme';
import { Icon } from '../icons/Icon';

/**
 * Чип-фільтр M3 (Filter chip): обведений, вибраний — залитий `secondary-container` з галочкою.
 * Висота 32, зона натискання з полями — 48. `role`: `checkbox` — кілька варіантів (алергени), `radio` — один із набору (категорії).
 */
export function FilterChip({ label, selected, onPress, role = 'checkbox' }: { label: string; selected: boolean; onPress: () => void; role?: 'checkbox' | 'radio' }) {
  const t = useTheme();
  const c = t.colors;
  const fg = selected ? c.onSecondaryContainer : c.onSurfaceVariant;
  return (
    <Pressable
      accessibilityRole={role}
      accessibilityLabel={label}
      accessibilityState={{ checked: selected }}
      onPress={onPress}
      hitSlop={{ top: 8, bottom: 8 }}
      style={[styles.chip, { minHeight: 32, borderRadius: t.radius.sm, backgroundColor: selected ? c.secondaryContainer : 'transparent', borderColor: selected ? c.secondaryContainer : c.outline }]}
    >
      {selected ? <Icon name="check" color={fg} size={size.iconSm} /> : null}
      <Text style={[t.type.labelLarge, { color: fg }]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  chip: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: space.md, borderWidth: 1 },
});
