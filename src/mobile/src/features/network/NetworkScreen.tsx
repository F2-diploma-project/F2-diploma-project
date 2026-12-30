import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { EmptyState, ScreenHeader, SegmentTabs, Tag } from '../../components/ui';
import { useBottomNavInset } from '../../components/ui/BottomNav';
import { formatMoney } from '../../data/format';
import type { NetworkService, NetworkSummary, NetworkVenueFigures } from '../../data/network';
import { useTheme } from '../../theme';
import { MetricCard } from '../analytics/MetricCard';
import { SettingsDivider, SettingsRow } from '../profile/SettingsRow';

type Period = 'week' | 'month';
type Load = { state: 'loading' } | { state: 'error' } | { state: 'ready'; name: string; summary: NetworkSummary };

const PERIODS: { value: Period; label: string }[] = [
  { value: 'week', label: '7 днів' },
  { value: 'month', label: '30 днів' },
];

/** Екрани «Мережі», що відкриваються з неї. */
export type NetworkLink = 'sales' | 'export' | 'closing-discount';

function PointCard({ venue, onPress }: { venue: NetworkVenueFigures; onPress: () => void }) {
  const t = useTheme();
  const c = t.colors;
  const figures = `${formatMoney(venue.recovered_revenue_minor)} · ${venue.saved_items_count} шт`;
  return (
    <View testID="point-card" style={{ backgroundColor: c.card, borderRadius: t.radius.card, paddingVertical: t.space.xs }}>
      <SettingsRow icon="storefront" title={venue.name} subtitle={figures} onPress={onPress} />
      {venue.status === 'suspended' ? (
        <View style={[styles.start, { paddingLeft: t.space.lg * 4, paddingBottom: t.space.md }]}>
          <Tag tone="neutral" icon="pause_circle" label="Призупинено" />
        </View>
      ) : null}
    </View>
  );
}

/** «Мережа» власника (PRD 7, FR-NET-07): підсумок усіх точок за 7 чи 30 днів і порівняння точок. */
export function NetworkScreen({ service, onOpenPoint, onOpen }: { service: NetworkService; onOpenPoint: (venue: { id: string; name: string }) => void; onOpen: (link: NetworkLink) => void }) {
  const t = useTheme();
  const c = t.colors;
  const inset = useBottomNavInset();
  const [period, setPeriod] = useState<Period>('week');
  const [load, setLoad] = useState<Load>({ state: 'loading' });
  const [attempt, setAttempt] = useState(0);

  const fetch = useCallback(() => Promise.all([service.network(), service.summary(period)]), [service, period]);

  useEffect(() => {
    let alive = true;
    fetch().then(
      ([network, summary]) => alive && setLoad({ state: 'ready', name: network.name, summary }),
      () => alive && setLoad({ state: 'error' }),
    );
    return () => {
      alive = false;
    };
  }, [fetch, attempt]);

  const title = load.state === 'ready' ? load.name : 'Мережа';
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
        <EmptyState icon="cloud_off" title="Немає звʼязку" text="Не вдалося завантажити мережу. Перевірте звʼязок і спробуйте ще раз." actionLabel="Спробувати ще раз" onAction={() => {
            setLoad({ state: 'loading' });
            setAttempt((n) => n + 1);
          }} />
      </View>
    );
  } else if (load.summary.venues.length === 0) {
    body = (
      <View style={styles.center}>
        <EmptyState icon="storefront" title="У мережі ще немає точок" text="Оператор платформи додасть ваші заклади до мережі." />
      </View>
    );
  } else {
    const { summary } = load;
    const card = { backgroundColor: c.card, borderRadius: t.radius.card };
    body = (
      <ScrollView contentContainerStyle={{ paddingHorizontal: t.space.lg, paddingBottom: inset, gap: t.space.lg }}>
        <SegmentTabs
          items={PERIODS}
          value={period}
          onChange={(next) => {
            setLoad({ state: 'loading' });
            setPeriod(next);
          }}
        />
        <View style={[styles.row, styles.stretch, { gap: t.space.md }]}>
          <MetricCard icon="paid" label="Відновлений дохід" value={formatMoney(summary.recovered_revenue_minor)} delta={null} />
          <MetricCard icon="eco" label="Врятовано товарів" value={`${summary.saved_items_count} шт`} delta={null} />
        </View>
        <View style={{ gap: t.space.sm }}>
          <Text accessibilityRole="header" style={[t.type.titleSmall, { color: c.onSurface }]}>Порівняння точок</Text>
          {summary.venues.map((venue) => (
            <PointCard key={venue.venue_id} venue={venue} onPress={() => onOpenPoint({ id: venue.venue_id, name: venue.name })} />
          ))}
        </View>
        <View style={[card, { paddingVertical: t.space.xs }]}>
          <SettingsRow icon="receipt_long" title="Журнал продажів" subtitle="Продажі всіх точок" onPress={() => onOpen('sales')} />
          <SettingsDivider />
          <SettingsRow icon="calculate" title="Експорт для бухгалтера" subtitle="Один файл по всіх точках" onPress={() => onOpen('export')} />
          {summary.venues.length > 1 ? (
            <>
              <SettingsDivider />
              <SettingsRow icon="schedule" title="Знижка до закриття для всіх точок" subtitle="Скопіювати правило з однієї точки" onPress={() => onOpen('closing-discount')} />
            </>
          ) : null}
        </View>
      </ScrollView>
    );
  }

  return (
    <SafeAreaView edges={['top']} style={[styles.flex, { backgroundColor: c.screen }]}>
      <ScreenHeader title={title} />
      {body}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  row: { flexDirection: 'row', alignItems: 'center' },
  stretch: { alignItems: 'stretch' },
  start: { alignItems: 'flex-start' },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingBottom: 160 },
});
