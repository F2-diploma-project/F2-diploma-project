import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useBottomNavInset } from '../../components/ui/BottomNav';
import { Banner, EmptyState, ScreenHeader, SegmentTabs } from '../../components/ui';
import { compareTrend, PERIOD_DAYS, trendRange, type AnalyticsService, type AnalyticsSummary, type TrendPoint } from '../../data/analytics';
import { formatMoney, formatPrice, formatTime, plural } from '../../data/format';
import { SettingsDivider, SettingsRow } from '../profile/SettingsRow';
import { useTheme } from '../../theme';
import { MetricCard } from './MetricCard';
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

/** Екрани обліку залишків (рішення Марії 2026-12-15), що відкриваються з «Аналітики». */
export type LedgerScreen = 'sales' | 'shift' | 'export';

/** Сьогоднішні цифри для підписів рядків (рішення Марії 2026-12-21); null — ще не завантажено чи не вдалося. */
interface Today {
  orders: number;
  notPickedUp: number;
  offered: number;
  unsold: number;
  unsoldMinor: number;
}

function journalHint(today: Today | null): string {
  if (!today) return 'Кожен продаж і чи його видано';
  if (today.orders === 0) return 'Сьогодні ще немає продажів';
  const sold = `Сьогодні ${today.orders} ${plural(today.orders, ['продаж', 'продажі', 'продажів'])}`;
  return today.notPickedUp > 0 ? `${sold} · ${today.notPickedUp} не забрали` : sold;
}

function shiftHint(today: Today | null): string {
  if (!today || today.offered === 0) return 'Опубліковано, продано й не продано за день';
  if (today.unsold === 0) return `Сьогодні опубліковано ${today.offered} шт · непроданих немає`;
  return `Сьогодні не продано ${today.unsold} шт · ${formatMoney(today.unsoldMinor)}`;
}

const signed = (n: number) => (n > 0 ? `+${n}` : n < 0 ? `−${Math.abs(n)}` : '0');

/** «Аналітика» адміністратора: відновлений дохід, врятовані товари й продажі по днях за 7 або 30 днів. */
export function AnalyticsScreen({ service, now = systemNow, onOpen }: { service: AnalyticsService; now?: () => Date; onOpen?: (screen: LedgerScreen) => void }) {
  const t = useTheme();
  const c = t.colors;
  const bottomInset = useBottomNavInset();
  const [period, setPeriod] = useState<Period>('week');
  const [load, setLoad] = useState<Load>({ state: 'loading' });
  const [today, setToday] = useState<Today | null>(null);

  /** Підписи рядків обліку; не вдалося — лишаються загальними, головне на екрані показники. */
  const fetchToday = useCallback(async (): Promise<Today | null> => {
    try {
      const shift = await service.shiftReport();
      const sales = await service.sales({ from: shift.date, to: shift.date, limit: 1 });
      return { orders: sales.totals.orders_count, notPickedUp: sales.totals.not_picked_up_count, offered: shift.totals.offered, unsold: shift.totals.unsold, unsoldMinor: shift.totals.unsold_minor };
    } catch {
      return null;
    }
  }, [service]);

  useEffect(() => {
    let alive = true;
    fetchToday().then((next) => alive && setToday(next));
    return () => {
      alive = false;
    };
  }, [fetchToday]);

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
    void fetchToday().then(setToday);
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
        <ActivityIndicator accessibilityLabel="Завантажуємо" color={c.primary} size="large" />
        <Text style={[t.type.bodyMedium, { color: c.onSurfaceVariant, marginTop: t.space.lg }]}>Рахуємо показники…</Text>
      </View>
    );
  } else if (load.state === 'error') {
    body = (
      <View style={styles.center}>
        <EmptyState icon="cloud_off" title="Немає звʼязку" text="Не вдалося завантажити аналітику. Перевірте звʼязок і спробуйте ще раз." actionLabel="Спробувати ще раз" onAction={refresh} />
      </View>
    );
  } else if (empty) {
    body = (
      <View style={styles.center}>
        <EmptyState icon="insert_chart" title="Ще немає продажів" text="Показники зʼявляться після першого виданого замовлення." />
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
            icon="paid"
            label="Відновлений дохід"
            value={formatPrice(data.summary.recovered_revenue_minor)}
            delta={diff.revenuePercent === null ? null : `${signed(diff.revenuePercent)} % ${AGAINST[data.period]}`}
          />
          <MetricCard icon="eco" label="Врятовано товарів" value={`${data.summary.saved_items_count} шт`} delta={`${signed(diff.itemsDelta)} шт ${AGAINST[data.period]}`} />
        </View>
        <SalesChart points={data.points.slice(-days)} period={data.period} />
        {onOpen ? (
          <View style={{ backgroundColor: c.card, borderRadius: t.radius.card, overflow: 'hidden' }}>
            <SettingsRow icon="shopping_bag" title="Журнал продажів" subtitle={journalHint(today)} onPress={() => onOpen('sales')} />
            <SettingsDivider />
            <SettingsRow icon="inventory_2" title="Звіт за зміну" subtitle={shiftHint(today)} onPress={() => onOpen('shift')} />
            <SettingsDivider />
            <SettingsRow icon="receipt_long" title="Експорт для бухгалтера" subtitle="Таблиця продажів і непроданого для Excel" onPress={() => onOpen('export')} />
          </View>
        ) : null}
        {!refreshFailed ? <Text style={[t.type.bodyMedium, { color: c.onSurfaceVariant }]}>{`Оновлено сьогодні о ${generated}`}</Text> : null}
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
      {ready?.refreshing ? <ActivityIndicator accessibilityLabel="Завантажуємо" color={c.primary} style={{ marginBottom: t.space.sm }} /> : null}
      {body}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  row: { flexDirection: 'row', alignItems: 'center' },
  stretch: { alignItems: 'stretch' },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingBottom: 160 },
});
