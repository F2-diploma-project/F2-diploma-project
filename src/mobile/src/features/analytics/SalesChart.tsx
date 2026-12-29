import { StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { bestDay, thousands, weekdayName, weekdayShort, type TrendPoint } from '../../data/analytics';
import { useTheme } from '../../theme';

const MONTHS_GEN = ['січня', 'лютого', 'березня', 'квітня', 'травня', 'червня', 'липня', 'серпня', 'вересня', 'жовтня', 'листопада', 'грудня'];
const BAR_MAX = 104;
const DATE_LABEL_WIDTH = 40;
/** З великим системним шрифтом дат під графіком менше (рішення Марії 2026-12-29: не обрізати, а показувати менше підписів). */
const LARGE_FONT_SCALE = 1.3;

const dayMonth = (date: string) => {
  const [, m, d] = date.split('-').map(Number);
  return `${d}\u00A0${MONTHS_GEN[m - 1]}`;
};
const shortDate = (date: string) => {
  const [, m, d] = date.split('-').map(Number);
  return `${d}.${String(m).padStart(2, '0')}`;
};

/**
 * «Графік продажів» (компонент продукту): стовпчики по днях, найкращий день — `primary`, решта — `primary-container`.
 * Тиждень — підписи днів і значень; 30 днів — вузькі стовпчики й кілька дат під ними.
 */
export function SalesChart({ points, period }: { points: TrendPoint[]; period: 'week' | 'month' }) {
  const t = useTheme();
  const c = t.colors;
  const week = period === 'week';
  const max = Math.max(...points.map((p) => p.revenue_minor), 1);
  const best = bestDay(points);
  const title = week ? 'Продажі за тиждень, ₴' : 'Продажі за 30 днів, ₴';
  const bestText = best ? ` Найкращий день — ${week ? weekdayName(best.date) : `${dayMonth(best.date)}, ${weekdayName(best.date)}`}.` : '';
  const summary = `${title.replace(', ₴', '')}: ${points.map((p) => `${week ? weekdayShort(p.date) : shortDate(p.date)} ${thousands(p.revenue_minor)} тис. ₴`).join(', ')}`;
  const { fontScale } = useWindowDimensions();
  const largeFont = fontScale > LARGE_FONT_SCALE;
  const labelIdx = new Set(largeFont ? [0, Math.floor((points.length - 1) / 2), points.length - 1] : [0, 7, 14, 21, points.length - 1]);
  const dateWidth = DATE_LABEL_WIDTH * Math.max(1, fontScale);

  return (
    <View style={[styles.card, { backgroundColor: c.card, borderRadius: t.radius.card, padding: t.space.md, gap: t.space.md }]}>
      <Text style={[t.type.titleSmall, { color: c.onSurface }]}>{title}</Text>
      <View accessible accessibilityLabel={summary} style={{ gap: t.space.xs }}>
        <View style={[styles.bars, { gap: week ? t.space.sm : 2, height: BAR_MAX + (week ? 22 : 0) }]}>
          {points.map((p) => {
            const isBest = best?.date === p.date;
            const h = p.revenue_minor > 0 ? Math.max(4, Math.round((p.revenue_minor / max) * BAR_MAX)) : 2;
            return (
              <View key={p.date} style={[styles.col, { gap: t.space.xs }]}>
                {week ? <Text style={[t.type.labelSmall, { color: c.onSurfaceVariant }]}>{thousands(p.revenue_minor)}</Text> : null}
                <View style={{ height: h, alignSelf: 'stretch', borderRadius: week ? t.radius.sm : 2, backgroundColor: isBest ? c.primary : c.primaryContainer }} />
              </View>
            );
          })}
        </View>
        <View style={[styles.row, { gap: week ? t.space.sm : 2 }]}>
          {points.map((p, i) => (
            <View key={p.date} style={styles.col}>
              {week ? (
                <Text style={[t.type.labelMedium, { color: c.onSurfaceVariant }]}>{weekdayShort(p.date)}</Text>
              ) : labelIdx.has(i) ? (
                <Text testID="chart-date" style={[t.type.labelSmall, styles.dateLabel, { width: dateWidth, color: c.onSurfaceVariant }]}>{shortDate(p.date)}</Text>
              ) : null}
            </View>
          ))}
        </View>
      </View>
      <Text style={[t.type.bodySmall, { color: c.onSurfaceVariant }]}>{`Значення в тисячах гривень.${bestText}`}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {},
  bars: { flexDirection: 'row', alignItems: 'flex-end' },
  row: { flexDirection: 'row' },
  col: { flex: 1, alignItems: 'center', justifyContent: 'flex-end' },
  dateLabel: { textAlign: 'center' },
});
