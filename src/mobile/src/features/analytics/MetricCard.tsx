import { StyleSheet, Text, View } from 'react-native';
import { Icon, type IconName } from '../../components/icons/Icon';
import { size, useTheme } from '../../theme';

/**
 * «Картка показника» (Figma): біла картка, плашка іконки `primary-container` по центру висоти підпису, значення й рядок під ним.
 * `note` — порівняння (бірюзове) на «Аналітиці» чи пояснення (сіре) в обліку залишків.
 */
export function MetricCard({ icon, label, value, delta, tone = 'primary', a11yLabel }: { icon: IconName; label: string; value: string; delta: string | null; tone?: 'primary' | 'muted'; /** Власний опис для читача екрана, коли число читається перед підписом («4 лоти опубліковано»). */ a11yLabel?: string }) {
  const t = useTheme();
  const c = t.colors;
  return (
    <View testID="metric" accessible accessibilityLabel={a11yLabel ?? [label, value, delta].filter(Boolean).join(', ')} style={[styles.metric, { backgroundColor: c.card, borderRadius: t.radius.card, padding: t.space.md, gap: t.space.sm }]}>
      <View testID="metric-head" style={[styles.row, { gap: t.space.sm }]}>
        <View style={[styles.plate, { backgroundColor: c.primaryContainer, borderRadius: t.radius.md }]}>
          <Icon name={icon} color={c.primary} size={t.size.iconSm} />
        </View>
        <Text style={[t.type.bodyMedium, styles.flex, { color: c.onSurface }]}>{label}</Text>
      </View>
      <Text style={[t.type.headlineMedium, { color: c.onSurface }]}>{value}</Text>
      {delta ? <Text style={[t.type.bodyMedium, { color: tone === 'primary' ? c.primary : c.onSurfaceVariant }]}>{delta}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  row: { flexDirection: 'row', alignItems: 'center' },
  metric: { flex: 1 },
  plate: { width: size.plate, height: size.plate, alignItems: 'center', justifyContent: 'center' },
});
