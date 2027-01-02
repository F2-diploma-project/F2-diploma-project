import { StyleSheet, Text, View } from 'react-native';
import { useTheme } from '../../theme';
import type { IconName } from '../icons/Icon';
import { IconChip } from './IconChip';

export type BannerKind = 'info' | 'ok' | 'warn' | 'error';

/**
 * Компонент Figma «Банер» (рішення Марії 2026-12-30): без обведення, заокруглення 20, поля й проміжок 12.
 * Інформація — біла картка `card` із плашкою `primary-container` (варіант А); успіх, попередження, помилка —
 * кольорові плашки з білою плашкою іконки `icon-plate`. Плашка під іконкою 36, заокруглення 12.
 */
export function Banner({ kind, icon, text }: { kind: BannerKind; icon: IconName; text: string }) {
  const t = useTheme();
  const c = t.colors;
  const look = {
    info: { bg: c.card, fg: c.onSurfaceVariant, icon: c.primary, plate: c.primaryContainer },
    ok: { bg: c.primaryContainer, fg: c.onPrimaryContainer, icon: c.primary, plate: c.iconPlate },
    warn: { bg: c.tertiaryContainer, fg: c.onTertiaryContainer, icon: c.tertiary, plate: c.iconPlate },
    error: { bg: c.errorContainer, fg: c.onErrorContainer, icon: c.error, plate: c.iconPlate },
  }[kind];
  return (
    <View
      testID="banner"
      accessibilityRole={kind === 'error' ? 'alert' : undefined}
      // Банер, що зʼявився чи змінився (напр. «Немає звʼязку»), програма читання з екрана оголошує сама.
      accessibilityLiveRegion={kind === 'error' ? 'assertive' : 'polite'}
      style={[styles.box, { backgroundColor: look.bg, borderRadius: t.radius.card, padding: t.space.md, gap: t.space.md }]}
    >
      <IconChip icon={icon} color={look.icon} background={look.plate} />
      <Text style={[t.type.bodyMedium, styles.text, { color: look.fg }]}>{text}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  box: { flexDirection: 'row', alignItems: 'center' },
  text: { flex: 1 },
});
