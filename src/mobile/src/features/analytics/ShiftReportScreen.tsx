import { useEffect, useState } from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { EmptyState, SegmentTabs, Tag, TopBar } from '../../components/ui';
import { addDays, isoDate, weekdayName, type AnalyticsService, type ShiftReport, type ShiftReportItem } from '../../data/analytics';
import { formatMoney, formatTime } from '../../data/format';
import { nameBesideSurpriseTag } from '../../data/surprise';
import { useTheme } from '../../theme';
import { dayMonth, Thumb } from './ledger';
import { MetricCard } from './MetricCard';

type Day = 'today' | 'yesterday';
const DAYS: { value: Day; label: string }[] = [
  { value: 'today', label: 'Сьогодні' },
  { value: 'yesterday', label: 'Вчора' },
];

type Load = { state: 'loading' } | { state: 'error' } | { state: 'ready'; report: ShiftReport };

const systemNow = () => new Date();

const pcs = (n: number) => `${n} шт`;
const withMoney = (n: number, minor: number) => (n > 0 ? `${pcs(n)} · ${formatMoney(minor)}` : pcs(n));

/** Мітка стану лота: ще в продажу чи знято з продажу (колір + іконка + текст). */
function LotTag({ item }: { item: ShiftReportItem }) {
  if (item.on_sale > 0) return <Tag tone="neutral" icon="schedule" label={`Ще в продажу: ${item.on_sale}`} />;
  if (item.withdrawn) return <Tag tone="neutral" icon="block" label="Знято з продажу" />;
  return null;
}

/**
 * Картка позиції звіту (рішення Марії 2026-12-21): мітка праворуч угорі на рівні назви, назва переноситься, не заходячи під мітку;
 * пʼять рядків чисел із тонкими розділювачами лише між рядками.
 */
function ItemCard({ item }: { item: ShiftReportItem }) {
  const t = useTheme();
  const c = t.colors;
  const rows: [string, string][] = [
    ['Опубліковано', pcs(item.offered)],
    ['Продано', withMoney(item.sold, item.sold_minor)],
    ['Видано', pcs(item.redeemed)],
    ['Не забрали', pcs(item.not_picked_up)],
    ['Не продано', withMoney(item.unsold, item.unsold_minor)],
  ];
  return (
    <View testID="shift-item" style={{ backgroundColor: c.card, borderRadius: t.radius.card, padding: t.space.md, gap: t.space.md }}>
      <View style={[styles.row, { gap: t.space.md }]}>
        <Thumb photo={item.photo_url} size={t.size.thumb} />
        <View style={[styles.flex, { gap: t.space.xs }]}>
          <View style={[styles.top, { gap: t.space.md }]}>
            <Text style={[t.type.titleMedium, styles.flex, { color: c.onSurface }]}>{item.is_surprise ? nameBesideSurpriseTag(item.lot_name) : item.lot_name}</Text>
            <LotTag item={item} />
          </View>
          <Text style={[t.type.bodyMedium, { color: c.onSurfaceVariant }]}>{`Видача до ${formatTime(item.pickup_to)}`}</Text>
          {/* Сюрприз — звичайна позиція з міткою, без окремого підсумку (рішення Марії, PRD 4.15.1–4.15.2). */}
          {item.is_surprise ? (
            <View style={styles.tagRow}>
              <Tag testID="surprise-tag" icon="shopping_bag" label="Сюрприз" tone="info" />
            </View>
          ) : null}
        </View>
      </View>
      <View>
        {rows.map(([label, value], i) => (
          <View key={label}>
            {i > 0 ? <View testID="row-divider" style={{ height: 1, backgroundColor: c.outlineVariant }} /> : null}
            <View accessible accessibilityLabel={`${label}: ${value}`} style={[styles.between, { paddingTop: i > 0 ? t.space.sm : 0, paddingBottom: i < rows.length - 1 ? t.space.sm : 0 }]}>
              <Text style={[t.type.bodyMedium, { color: c.onSurface }]}>{label}</Text>
              <Text style={[t.type.bodyMedium, { color: c.onSurface }]}>{value}</Text>
            </View>
          </View>
        ))}
      </View>
    </View>
  );
}

/** «Звіт за зміну»: що виставили на продаж за день закладу і що з цим сталося (рішення Марії 2026-12-15 і 2026-12-20). */
export function ShiftReportScreen({ service, onBack, now = systemNow }: { service: AnalyticsService; onBack: () => void; now?: () => Date }) {
  const t = useTheme();
  const c = t.colors;
  const [day, setDay] = useState<Day>('today');
  const [load, setLoad] = useState<Load>({ state: 'loading' });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let alive = true;
    service.shiftReport(day === 'today' ? undefined : addDays(isoDate(now()), -1)).then(
      (report) => alive && setLoad({ state: 'ready', report }),
      () => alive && setLoad({ state: 'error' }),
    );
    return () => {
      alive = false;
    };
  }, [service, day, now, attempt]);

  let body: React.ReactNode;
  if (load.state === 'loading') {
    body = (
      <View style={styles.center}>
        <ActivityIndicator accessibilityLabel="Завантажуємо" color={c.primary} size="large" />
      </View>
    );
  } else if (load.state === 'error') {
    body = (
      <View style={styles.center}>
        <EmptyState icon="cloud_off" title="Немає звʼязку" text="Не вдалося завантажити звіт. Перевірте звʼязок і спробуйте ще раз." actionLabel="Спробувати ще раз" onAction={() => {
            setLoad({ state: 'loading' });
            setAttempt((n) => n + 1);
          }} />
      </View>
    );
  } else if (load.report.items.length === 0) {
    body = (
      <View style={styles.center}>
        <EmptyState icon="inventory_2" title="Цього дня нічого не публікували" text="У звіті зʼявляться лоти, вікно видачі яких закінчується цього дня." />
      </View>
    );
  } else {
    const { report } = load;
    const s = report.totals;
    // Продане = видано + чекає видачі + не забрали; «чекає» показуємо, щоб числа сходились (П5 експертної оцінки).
    const awaiting = Math.max(0, s.sold - s.redeemed - s.not_picked_up);
    const soldParts = [`${s.sold} шт`, `видано ${s.redeemed}`, ...(awaiting > 0 ? [`очікує ${awaiting}`] : []), `не забрали ${s.not_picked_up}`];
    body = (
      <ScrollView contentContainerStyle={{ paddingHorizontal: t.space.lg, paddingBottom: t.space.xl, gap: t.space.sm }}>
        <View style={[styles.row, styles.stretch, { gap: t.space.md, marginBottom: t.space.sm }]}>
          <MetricCard icon="paid" label="Продано" value={formatMoney(s.sold_minor)} delta={soldParts.join(' · ')} tone="muted" />
          <MetricCard icon="inventory_2" label="Не продано" value={formatMoney(s.unsold_minor)} delta={`${s.unsold} шт · ще в продажу ${s.on_sale}`} tone="muted" />
        </View>
        <Text accessibilityRole="header" style={[t.type.titleSmall, { color: c.onSurface }]}>{`Позиції · ${weekdayName(report.date)}, ${dayMonth(report.date)} · опубліковано ${s.offered} шт`}</Text>
        {report.items.map((item) => (
          <ItemCard key={item.lot_id} item={item} />
        ))}
      </ScrollView>
    );
  }

  return (
    <SafeAreaView edges={['top']} style={[styles.flex, { backgroundColor: c.screen }]}>
      <TopBar title="Звіт за зміну" onBack={onBack} />
      <View style={{ paddingHorizontal: t.space.lg, paddingBottom: t.space.lg }}>
        <SegmentTabs
          items={DAYS}
          value={day}
          onChange={(next) => {
            if (next === day) return;
            setLoad({ state: 'loading' });
            setDay(next);
          }}
        />
      </View>
      {body}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  tagRow: { flexDirection: 'row' },
  flex: { flex: 1 },
  row: { flexDirection: 'row', alignItems: 'center' },
  top: { flexDirection: 'row', alignItems: 'flex-start' },
  between: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  stretch: { alignItems: 'stretch' },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingBottom: 160 },
});
