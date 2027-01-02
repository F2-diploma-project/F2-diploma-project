import { useState } from 'react';
import { StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { bestDay, thousands, weekdayName, weekdayShort, type TrendPoint } from '../../data/analytics';
import { useTheme } from '../../theme';
import { shortDayMonth } from './ledger';

const MONTHS_GEN = ['січня', 'лютого', 'березня', 'квітня', 'травня', 'червня', 'липня', 'серпня', 'вересня', 'жовтня', 'листопада', 'грудня'];
const BAR_MAX = 104;
/** Половина ширини підпису дати — щоб підпис стояв по центру свого стовпчика. */
const DATE_HALF = 26;
/** З великим системним шрифтом дат під графіком менше (рішення Марії 2026-12-29: не обрізати, а показувати менше підписів). */
const LARGE_FONT_SCALE = 1.3;

const dayMonth = (date: string) => {
  const [, m, d] = date.split('-').map(Number);
  return `${d}\u00A0${MONTHS_GEN[m - 1]}`;
};

/**
 * «Графік продажів» (компонент продукту): стовпчики по днях, найкращий день — `primary`, решта — `primary-container`.
 * Тиждень — підписи днів і значень; 30 днів — вузькі стовпчики й дати кожного 7-го дня, повністю (П6 експертної оцінки).
 */
export function SalesChart({ points, period }: { points: TrendPoint[]; period: 'week' | 'month' }) {
  const t = useTheme();
  const c = t.colors;
  const week = period === 'week';
  const max = Math.max(...points.map((p) => p.revenue_minor), 1);
  const best = bestDay(points);
  const title = week ? 'Продажі за тиждень, тис. ₴' : 'Продажі за 30 днів, тис. ₴';
  const bestText = best ? ` Найкращий день — ${week ? weekdayName(best.date) : `${dayMonth(best.date)}, ${weekdayName(best.date)}`}.` : '';
  const summary = `${title.replace(', тис. ₴', '')}: ${points.map((p) => `${week ? weekdayShort(p.date) : shortDayMonth(p.date)} ${thousands(p.revenue_minor)} тис. ₴`).join(', ')}`;
  // Кожен 7-й (з великим шрифтом — 14-й) день, рахуючи від сьогодні (останній стовпчик), — щоб останній підпис завжди був сьогодні.
  const { fontScale } = useWindowDimensions();
  const scale = Math.max(1, fontScale);
  const step = fontScale > LARGE_FONT_SCALE ? 14 : 7;
  const half = DATE_HALF * scale;
  const labelIdx = new Set(points.map((_, i) => i).filter((i) => (points.length - 1 - i) % step === 0));
  const [width, setWidth] = useState(0);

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
        {week ? (
          <View style={[styles.row, { gap: t.space.sm }]}>
            {points.map((p) => (
              <View key={p.date} style={styles.col}>
                <Text style={[t.type.labelSmall, { color: c.onSurfaceVariant }]}>{weekdayShort(p.date)}</Text>
              </View>
            ))}
          </View>
        ) : (
          // Дати — над своїм стовпчиком, але не обмежені його шириною: крайні притиснуті до країв картки.
          <View onLayout={(e) => setWidth(e.nativeEvent.layout.width)} style={[styles.dates, { height: t.type.labelSmall.lineHeight * scale }]}>
            {points.map((p, i) => {
              if (!labelIdx.has(i)) return null;
              const center = ((i + 0.5) / points.length) * width;
              const left = Math.min(Math.max(center - half, 0), Math.max(width - half * 2, 0));
              return (
                <Text key={p.date} testID="chart-date" style={[t.type.labelSmall, styles.dateLabel, { left, width: half * 2, color: c.onSurfaceVariant }]}>{shortDayMonth(p.date)}</Text>
              );
            })}
          </View>
        )}
      </View>
      {bestText ? <Text style={[t.type.bodyMedium, { color: c.onSurfaceVariant }]}>{bestText.trim()}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {},
  bars: { flexDirection: 'row', alignItems: 'flex-end' },
  row: { flexDirection: 'row' },
  col: { flex: 1, alignItems: 'center', justifyContent: 'flex-end' },
  dates: { position: 'relative' },
  dateLabel: { position: 'absolute', textAlign: 'center' },
});
