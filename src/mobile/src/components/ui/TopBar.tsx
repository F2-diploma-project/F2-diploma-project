import { Pressable, StyleSheet, Text, View } from 'react-native';
import { IconButton } from 'react-native-paper';
import { size, space, useTheme } from '../../theme';
import { Icon, type IconName } from '../icons/Icon';

/**
 * Шапка екранів, що відкриваються поверх (рішення Марії, 2026-11-15):
 * стрілка «Назад» (крок назад у потоці) — ліворуч, хрестик «Закрити» (вийти з потоку) — праворуч.
 * Дія екрана (напр. «Змінити заклад») — кругла тональна кнопка праворуч, як дії в шапці списків.
 */
export function TopBar({ title, onBack, onClose, action }: { title: string; onBack?: () => void; onClose?: () => void; action?: { icon: IconName; label: string; onPress: () => void } }) {
  const t = useTheme();
  const c = t.colors;
  const button = (icon: 'arrow_back' | 'close', label: string, onPress: () => void) => (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} hitSlop={4} style={[styles.icon, { width: t.size.touchMin, height: t.size.touchMin }]}>
      <Icon name={icon} color={c.onSurface} />
    </Pressable>
  );
  return (
    <View testID="top-bar" style={[styles.row, { paddingVertical: t.space.sm, paddingLeft: onBack ? t.space.sm : t.space.lg, paddingRight: t.space.sm, gap: t.space.xs }]}>
      {onBack ? button('arrow_back', 'Назад', onBack) : null}
      <Text accessibilityRole="header" style={[t.type.titleLarge, styles.title, { color: c.onSurface }]}>{title}</Text>
      {action ? (
        <IconButton
          mode="contained-tonal"
          size={t.size.icon}
          accessibilityLabel={action.label}
          onPress={action.onPress}
          icon={({ color }) => <Icon name={action.icon} color={color} />}
          style={styles.action}
        />
      ) : null}
      {onClose ? button('close', 'Закрити', onClose) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', minHeight: 64 },
  icon: { alignItems: 'center', justifyContent: 'center' },
  title: { flex: 1 },
  // Кругла кнопка видима повністю, тож від краю екрана — 16, як поля екрана (8 тут + 8 у шапці).
  action: { margin: 0, marginRight: space.sm, width: size.touchMin, height: size.touchMin },
});
