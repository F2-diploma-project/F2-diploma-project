import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useTheme } from '../../theme';
import { IconChip } from './IconChip';
import type { IconName } from '../icons/Icon';

/** Світле сповіщення (замість темного снекбару): плашка з іконкою, текст і дія. */
export function Toast({ text, actionLabel, onAction, icon = 'check_circle' }: { text: string; actionLabel?: string; onAction?: () => void; icon?: IconName }) {
  const t = useTheme();
  const c = t.colors;
  return (
    <View style={[styles.box, t.shadow.soft, { backgroundColor: c.card, borderRadius: t.radius.card, gap: t.space.md, paddingLeft: t.space.md, paddingRight: t.space.sm, paddingVertical: t.space.sm }]}>
      <IconChip icon={icon} color={c.primary} background={c.primaryContainer} radius={t.radius.plate} />
      <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={[t.type.bodyLarge, styles.text, { color: c.onSurface }]}>{text}</Text>
      {actionLabel && onAction ? (
        <Pressable accessibilityRole="button" accessibilityLabel={actionLabel} onPress={onAction} style={[styles.action, { minHeight: t.size.touchMin, borderRadius: t.radius.full, paddingHorizontal: t.space.md }]}>
          <Text style={[t.type.labelLarge, { color: c.primary }]}>{actionLabel}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  box: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  text: { flex: 1 },
  action: { justifyContent: 'center' },
});
