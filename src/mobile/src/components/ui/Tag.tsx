import { StyleSheet, Text, View } from 'react-native';
import { Icon, type IconName } from '../icons/Icon';
import { useTheme } from '../../theme';

export type TagTone = 'info' | 'warning' | 'error' | 'neutral';

/**
 * «Мітка» — одна капсула для статусів і підписів (правило «Компоненти», рішення Марії 2026-12-15; розміри — її правка
 * в Figma 2026-12-18): однакові висота, відступи, іконка й шрифт, тони різняться лише кольором. Статус = колір + іконка + текст.
 */
export function Tag({ icon, label, tone, testID, accessibilityLabel }: { icon: IconName; label: string; tone: TagTone; testID?: string; accessibilityLabel?: string }) {
  const t = useTheme();
  const c = t.colors;
  const look = {
    info: { bg: c.primaryContainer, fg: c.onPrimaryContainer },
    warning: { bg: c.tertiaryContainer, fg: c.onTertiaryContainer },
    error: { bg: c.errorContainer, fg: c.onErrorContainer },
    neutral: { bg: c.surfaceVariant, fg: c.onSurfaceVariant },
  }[tone];
  return (
    <View
      testID={testID}
      accessibilityLabel={accessibilityLabel}
      style={[
        styles.tag,
        { backgroundColor: look.bg, borderRadius: t.radius.full, gap: t.space.xs, paddingVertical: t.size.tagChipPadY, paddingLeft: t.size.tagChipPadLeft, paddingRight: t.size.tagChipPadRight },
      ]}
    >
      <Icon name={icon} color={look.fg} size={t.size.iconChip} />
      <Text style={[t.type.bodyMedium, { color: look.fg }]}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  tag: { flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start' },
});
