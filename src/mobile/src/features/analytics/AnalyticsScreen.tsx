import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Icon, type IconName } from '../../components/icons/Icon';
import { useBottomNavInset } from '../../components/ui/BottomNav';
import { Banner, EmptyState, ScreenHeader, SegmentTabs } from '../../components/ui';
import { compareTrend, PERIOD_DAYS, trendRange, type AnalyticsService, type AnalyticsSummary, type TrendPoint } from '../../data/analytics';
import { formatPrice, formatTime } from '../../data/format';
import { size, useTheme } from '../../theme';
import { SalesChart } from './SalesChart';

type Period = 'week' | 'month';
interface Data {
  period: Period;
  summary: AnalyticsSummary;
  /** Поточний і попередній період — для порівняння. */
  points: TrendPoint[];
}
type Load = { state: 'loading' } | { state: 'error' } | { state: 'ready'; data: Data; refreshFailed: boolean; refreshing: boolean };

const PERIODS: { value: Period; label: string }[] = [
  { value: 'week', label: '7 днів' },
  { value: 'month', label: '30 днів' },
];
const AGAINST: Record<Period, string> = { week: 'до минулого тижня', month: 'до попередніх 30 днів' };

const systemNow = () => new Date();

const signed = (n: number) => (n > 0 ? `+${n}` : n < 0 ? `−${Math.abs(n)}` : '0');

function MetricCard({ icon, label, value, delta }: { icon: IconName; label: string; value: string; delta: string | null }) {
  const t = useTheme();
  const c = t.colors;
  return (
    <View accessible accessibilityLabel={[label, value, delta].filter(Boolean).join(', ')} style={[styles.metric, { backgroundColor: c.card, borderRadius: t.radius.card, padding: t.space.lg, gap: t.space.sm }]}>
      <View testID="metric-head" style={[styles.row, { gap: t.space.sm }]}>
        <View style={[styles.plate, { backgroundColor: c.primaryContainer, borderRadius: t.radius.sm }]}>
          <Icon name={icon} color={c.primary} size={t.size.iconSm} />
        </View>
        <Text style={[t.type.bodyLarge, styles.flex, { color: c.onSurface }]}>{label}</Text>
      </View>
      <Text numberOfLines={1} adjustsFontSizeToFit style={[t.type.headlineMedium, { color: c.onSurface }]}>{value}</Text>
      {delta ? <Text style={[t.type.bodySmall, { color: c.primary }]}>{delta}</Text> : null}
    </View>
  );
}

/** «Аналітика» адміністратора: відновлений дохід, врятовані товари й продажі по днях за 7 або 30 днів. */
export function AnalyticsScreen({ service, now = systemNow }: { service: AnalyticsService; now?: () => Date }) {
  const t = useTheme();
  const c = t.colors;
  const bottomInset = useBottomNavInset();
  const [period, setPeriod] = useState<Period>('week');
  const [load, setLoad] = useState<Load>({ state: 'loading' });

  const fetchData = useCallback(async (p: Period): Promise<Data> => {
    const range = trendRange(p, now());
    const [summary, trend] = await Promise.all([service.summary(p), service.salesTrend(range.from, range.to)]);
    return { period: p, summary, points: trend.points };
  }, [service, now]);

  useEffect(() => {
    let alive = true;
    fetchData(period).then(
      (data) => alive && setLoad({ state: 'ready', data, refreshFailed: false, refreshing: false }),
      () => alive && setLoad({ state: 'error' }),
    );
    return () => {
      alive = false;
    };
  }, [fetchData, period]);

  const refresh = async () => {
    if (load.state !== 'ready') {
      setLoad({ state: 'loading' });
    } else {
      setLoad({ ...load, refreshing: true });
    }
    try {
      const data = await fetchData(period);
      setLoad({ state: 'ready', data, refreshFailed: false, refreshing: false });
    } catch {
      setLoad((prev) => (prev.state === 'ready' ? { ...prev, refreshFailed: true, refreshing: false } : { state: 'error' }));
    }
  };

  const ready = load.state === 'ready' ? load : null;
  const empty = ready ? ready.data.summary.recovered_revenue_minor === 0 && ready.data.summary.saved_items_count === 0 && ready.data.points.every((p) => p.revenue_minor === 0) : false;

  let body: React.ReactNode;
  if (load.state === 'loading') {
    body = (
      <View style={styles.center}>
        <ActivityIndicator color={c.primary} size="large" />
        <Text style={[t.type.bodyLarge, { color: c.onSurfaceVariant, marginTop: t.space.lg }]}>Рахуємо показники…</Text>
      </View>
    );
  } else if (load.state === 'error') {
    body = (
      <View style={styles.center}>
        <EmptyState icon="cloud_off" title="Немає зв’язку" text="Не вдалося завантажити аналітику. Перевірте інтернет і спробуйте ще раз." actionLabel="Спробувати ще раз" onAction={refresh} />
      </View>
    );
  } else if (empty) {
    body = (
      <View style={styles.center}>
        <EmptyState icon="bar_chart" title="Ще немає продажів" text="Показники з’являться після першого виданого замовлення." />
      </View>
    );
  } else {
    const { data, refreshFailed } = load;
    const days = PERIOD_DAYS[data.period];
    const diff = compareTrend(data.points, days);
    const generated = formatTime(data.summary.generated_at);
    body = (
      <ScrollView contentContainerStyle={{ paddingHorizontal: t.space.lg, paddingBottom: bottomInset, gap: t.space.md }}>
        {refreshFailed ? <Banner kind="error" icon="cloud_off" text={`Не вдалося оновити дані. Показуємо збережені о ${generated}.`} /> : null}
        <View style={[styles.row, styles.stretch, { gap: t.space.md }]}>
          <MetricCard
            icon="payments"
            label="Відновлений дохід"
            value={formatPrice(data.summary.recovered_revenue_minor)}
            delta={diff.revenuePercent === null ? null : `${signed(diff.revenuePercent)} % ${AGAINST[data.period]}`}
          />
          <MetricCard icon="eco" label="Врятовано товарів" value={`${data.summary.saved_items_count} шт`} delta={`${signed(diff.itemsDelta)} шт ${AGAINST[data.period]}`} />
        </View>
        <SalesChart points={data.points.slice(-days)} period={data.period} />
        {!refreshFailed ? <Text style={[t.type.bodySmall, { color: c.onSurfaceVariant }]}>{`Оновлено сьогодні о ${generated}`}</Text> : null}
      </ScrollView>
    );
  }

  const showControls = load.state !== 'error' && !empty;
  return (
    <SafeAreaView edges={['top']} style={[styles.flex, { backgroundColor: c.screen }]}>
      <ScreenHeader title="Аналітика" action={ready && !empty ? { icon: 'refresh', label: 'Оновити', onPress: refresh } : undefined} />
      {showControls ? (
        <View style={{ paddingHorizontal: t.space.lg, paddingBottom: t.space.lg }}>
          <SegmentTabs
            items={PERIODS}
            value={period}
            onChange={(next) => {
              if (next === period) return;
              setLoad({ state: 'loading' });
              setPeriod(next);
            }}
          />
        </View>
      ) : null}
      {ready?.refreshing ? <ActivityIndicator color={c.primary} style={{ marginBottom: t.space.sm }} /> : null}
      {body}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  row: { flexDirection: 'row', alignItems: 'center' },
  stretch: { alignItems: 'stretch' },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingBottom: 160 },
  metric: { flex: 1 },
  plate: { width: size.plate, height: size.plate, alignItems: 'center', justifyContent: 'center' },
});
