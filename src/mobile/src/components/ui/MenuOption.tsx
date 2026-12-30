import type { ReactNode } from 'react';
import { StyleSheet, Text, View, type StyleProp, type TextStyle } from 'react-native';
import { TouchableRipple } from 'react-native-paper';
import { useTheme } from '../../theme';

/**
 * Пункт випадного меню (Paper `Menu`): назва переноситься на наступний рядок, а не обрізається «…»
 * (рішення Марії, 2026-12-29) — `Menu.Item` з Paper тримає назву в одному рядку. Висота не менша за 48.
 * `leading` / `trailing` — позначка вибраного й допоміжний текст (зсув часового поясу).
 */
export function MenuOption({
  title,
  onPress,
  leading,
  trailing,
  selected,
  titleStyle,
}: {
  title: string;
  onPress: () => void;
  leading?: ReactNode;
  trailing?: ReactNode;
  selected?: boolean;
  titleStyle?: StyleProp<TextStyle>;
}) {
  const t = useTheme();
  return (
    <TouchableRipple onPress={onPress} accessibilityRole="menuitem" accessibilityLabel={title} accessibilityState={selected === undefined ? undefined : { selected }}>
      <View style={[styles.row, { minHeight: t.size.touchMin, paddingHorizontal: t.space.md, paddingVertical: t.space.xs, gap: t.space.md }]}>
        {leading}
        <Text style={[t.type.bodyLarge, { color: t.colors.onSurface }, styles.title, titleStyle]}>{title}</Text>
        {trailing}
      </View>
    </TouchableRipple>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center' },
  title: { flexShrink: 1, flexGrow: 1 },
});
