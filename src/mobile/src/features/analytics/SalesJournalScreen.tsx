import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { AppButton, EmptyRow, EmptyState, FilterChip, SegmentTabs, Tag, TopBar } from '../../components/ui';
import type { AnalyticsService, SaleRecord, SaleState, SalesJournal } from '../../data/analytics';
import { formatMoney, formatTime, plural } from '../../data/format';
import { receiptTag } from '../../data/orders';
import { useTheme } from '../../theme';
import { dayTitle, LEDGER_PERIODS, ledgerRange, Thumb, type LedgerPeriod } from './ledger';
import { MetricCard } from './MetricCard';

const PAGE = 50;

const STATES: { value: SaleState | 'all'; label: string }[] = [
  { value: 'all', label: 'Усі' },
  { value: 'awaiting', label: 'Очікують' },
  { value: 'not_picked_up', label: 'Не забрали' },
  { value: 'redeemed', label: 'Видано' },
  { value: 'refunded', label: 'Повернено' },
];

const SOLD_LABEL: Record<LedgerPeriod, string> = { today: 'Продано сьогодні', yesterday: 'Продано вчора', week: 'Продано за 7 днів', month: 'Продано за 30 днів' };

type Row = { kind: 'day'; key: string; title: string } | { kind: 'sale'; key: string; sale: SaleRecord };
type Load = { state: 'loading' } | { state: 'error' } | { state: 'ready'; journal: SalesJournal; items: SaleRecord[]; more: 'idle' | 'loading' | 'failed' };

const systemNow = () => new Date();

/** Стан продажу = колір + іконка + текст (правила дизайну). */
function SaleTag({ sale }: { sale: SaleRecord }) {
  if (sale.state === 'refunded') return <Tag tone="neutral" icon="cached" label="Повернено" />;
  if (sale.state === 'redeemed') return <Tag tone="info" icon="check_circle" label={sale.redeemed_at ? `Видано о ${formatTime(sale.redeemed_at)}` : 'Видано'} />;
  if (sale.state === 'not_picked_up') return <Tag tone="warning" icon="warning" label="Не забрали" />;
  return <Tag tone="neutral" icon="schedule" label="Очікує видачі" />;
}

/** Мітка фіскального чека; у поверненого продажу — лише «Повернено». */
function ReceiptTag({ sale }: { sale: SaleRecord }) {
  if (!sale.fiscal_receipt || sale.state === 'refunded') return null;
  const tag = receiptTag(sale.fiscal_receipt);
  return <Tag tone={tag.tone} icon={tag.icon} label={tag.label} />;
}

function SaleCard({ sale, onOpen }: { sale: SaleRecord; onOpen?: (orderId: string) => void }) {
  const t = useTheme();
  const c = t.colors;
  const details = `× ${sale.quantity} · ${formatMoney(sale.unit_price_minor)} · куплено о ${formatTime(sale.purchased_at)}`;
  return (
    <Pressable testID="sale-card" accessible accessibilityRole={onOpen ? 'button' : undefined} onPress={onOpen ? () => onOpen(sale.order_id) : undefined} accessibilityLabel={`${sale.lot_name}, ${formatMoney(sale.total_minor)}, ${sale.venue_name ? `${sale.venue_name}, ` : ''}${details}`} style={[styles.row, { backgroundColor: c.card, borderRadius: t.radius.card, padding: t.space.md, gap: t.space.md }]}>
      <Thumb photo={sale.photo_url} size={t.size.thumbLg} />
      {/* Назва → деталі 4, мітки — 8 під текстом (рішення Марії 2026-12-30). */}
      <View style={[styles.flex, { gap: t.space.xs }]}>
        <View style={[styles.top, { gap: t.space.md }]}>
          <Text style={[t.type.titleMedium, styles.flex, { color: c.onSurface }]}>{sale.lot_name}</Text>
          <Text style={[t.type.titleMedium, { color: c.onSurface }]}>{formatMoney(sale.total_minor)}</Text>
        </View>
        {sale.venue_name ? <Text style={[t.type.bodyMedium, { color: c.onSurface }]}>{sale.venue_name}</Text> : null}
        <Text style={[t.type.bodyMedium, { color: c.onSurfaceVariant }]}>{details}</Text>
        <View style={[styles.start, { gap: t.space.sm, marginTop: t.space.xs }]}>
          <SaleTag sale={sale} />
          <ReceiptTag sale={sale} />
        </View>
      </View>
    </Pressable>
  );
}

/**
 * «Журнал продажів» адміністратора: кожен продаж за період, за днями, з фільтром за станом видачі (рішення Марії 2026-12-21).
 * З `venues` — зведений журнал мережі (PRD 7): назва точки в рядку й фільтр «Усі точки» / точка.
 */
export function SalesJournalScreen({
  service,
  venues,
  onBack,
  onClose,
  onOpenOrder,
  now = systemNow,
}: {
  service: Pick<AnalyticsService, 'sales'>;
  venues?: { id: string; name: string }[];
  onBack: () => void;
  onClose: () => void;
  onOpenOrder?: (orderId: string) => void;
  now?: () => Date;
}) {
  const t = useTheme();
  const c = t.colors;
  const [period, setPeriod] = useState<LedgerPeriod>('today');
  const [filter, setFilter] = useState<SaleState | 'all'>('all');
  const [venue, setVenue] = useState<string | null>(null);
  const [load, setLoad] = useState<Load>({ state: 'loading' });
  const [attempt, setAttempt] = useState(0);
  /** Номер запиту: сторінка, що прийшла після зміни періоду чи фільтра, відкидається. */
  const request = useRef(0);
  const range = ledgerRange(period, now());
  const today = range.to;

  const query = useCallback(
    (cursor?: string) =>
      service.sales({ ...ledgerRange(period, now()), venue_id: venue ?? undefined, state: filter === 'all' ? undefined : filter, cursor, limit: PAGE }),
    [service, period, filter, venue, now],
  );

  useEffect(() => {
    let alive = true;
    query().then(
      (journal) => alive && setLoad({ state: 'ready', journal, items: journal.items, more: 'idle' }),
      () => alive && setLoad({ state: 'error' }),
    );
    return () => {
      alive = false;
    };
  }, [query, attempt]);

  /** Новий період, фільтр чи повтор: показати завантаження й попросити дані заново. */
  const change = (apply: () => void) => {
    request.current += 1;
    setLoad({ state: 'loading' });
    apply();
  };

  const loadMore = async (retry = false) => {
    if (load.state !== 'ready' || load.more === 'loading' || (load.more === 'failed' && !retry) || !load.journal.next_cursor) return;
    const current = load;
    const id = request.current;
    setLoad({ ...current, more: 'loading' });
    try {
      const next = await query(current.journal.next_cursor ?? undefined);
      if (id !== request.current) return;
      setLoad({ state: 'ready', journal: { ...next, totals: current.journal.totals, days: current.journal.days }, items: [...current.items, ...next.items], more: 'idle' });
    } catch {
      if (id === request.current) setLoad({ ...current, more: 'failed' });
    }
  };

  const header = (
    <>
      <TopBar title="Журнал продажів" onBack={onBack} onClose={onClose} />
      <View style={{ paddingHorizontal: t.space.lg, paddingBottom: t.space.lg, gap: t.space.lg }}>
        <SegmentTabs items={LEDGER_PERIODS} value={period} onChange={(next) => change(() => setPeriod(next))} />
        {venues && venues.length > 1 ? (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} accessibilityRole="radiogroup" accessibilityLabel="Точка" contentContainerStyle={{ gap: t.space.sm }}>
            <FilterChip role="radio" label="Усі точки" selected={venue === null} onPress={() => change(() => setVenue(null))} />
            {venues.map((v) => (
              <FilterChip key={v.id} role="radio" label={v.name} selected={venue === v.id} onPress={() => change(() => setVenue(v.id))} />
            ))}
          </ScrollView>
        ) : null}
      </View>
    </>
  );

  if (load.state === 'loading') {
    return (
      <SafeAreaView edges={['top']} style={[styles.flex, { backgroundColor: c.screen }]}>
        {header}
        <View style={styles.center}>
          <ActivityIndicator accessibilityLabel="Завантажуємо" color={c.primary} size="large" />
        </View>
      </SafeAreaView>
    );
  }
  if (load.state === 'error') {
    return (
      <SafeAreaView edges={['top']} style={[styles.flex, { backgroundColor: c.screen }]}>
        {header}
        <View style={styles.center}>
          <EmptyState icon="cloud_off" title="Немає звʼязку" text="Не вдалося завантажити журнал. Перевірте звʼязок і спробуйте ще раз." actionLabel="Спробувати ще раз" onAction={() => change(() => setAttempt((n) => n + 1))} />
        </View>
      </SafeAreaView>
    );
  }

  const { journal, items } = load;
  const totals = journal.totals;
  if (totals.orders_count === 0) {
    return (
      <SafeAreaView edges={['top']} style={[styles.flex, { backgroundColor: c.screen }]}>
        {header}
        <View style={styles.center}>
          <EmptyState icon="shopping_bag" title="Продажів ще немає" text="Тут зʼявляться покупки за вибраний період." />
        </View>
      </SafeAreaView>
    );
  }

  const daySum = new Map(journal.days.map((d) => [d.date, d.revenue_minor]));
  const rows: Row[] = [];
  let lastDay: string | null = null;
  for (const sale of items) {
    if (period !== 'today' && sale.purchased_date !== lastDay) {
      lastDay = sale.purchased_date;
      rows.push({ kind: 'day', key: `day-${lastDay}`, title: `${dayTitle(lastDay, today)} · ${formatMoney(daySum.get(lastDay) ?? 0)}` });
    }
    rows.push({ kind: 'sale', key: sale.order_id, sale });
  }

  const listHeader = (
    <View style={{ gap: t.space.lg }}>
      <View style={[styles.row, styles.stretch, { gap: t.space.md }]}>
        <MetricCard icon="paid" label={SOLD_LABEL[period]} value={formatMoney(totals.revenue_minor)} delta={`${totals.orders_count} ${plural(totals.orders_count, ['замовлення', 'замовлення', 'замовлень'])}`} tone="muted" />
        <MetricCard icon="shopping_bag" label="Продано товарів" value={`${totals.items_count} шт`} delta={`видано ${totals.redeemed_items_count} шт`} tone="muted" />
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} accessibilityRole="radiogroup" accessibilityLabel="Стан видачі" contentContainerStyle={{ gap: t.space.sm }}>
        {STATES.map((s) => (
          <FilterChip key={s.value} role="radio" label={s.label} selected={filter === s.value} onPress={() => change(() => setFilter(s.value))} />
        ))}
      </ScrollView>
      {period === 'today' ? <Text accessibilityRole="header" style={[t.type.titleSmall, { color: c.onSurface }]}>Продажі</Text> : null}
    </View>
  );

  return (
    <SafeAreaView edges={['top']} style={[styles.flex, { backgroundColor: c.screen }]}>
      {header}
      <FlatList
        data={rows}
        keyExtractor={(row) => row.key}
        ListHeaderComponent={listHeader}
        contentContainerStyle={{ paddingHorizontal: t.space.lg, paddingBottom: t.space.xl, gap: t.space.sm }}
        renderItem={({ item }) =>
          item.kind === 'day' ? (
            <Text accessibilityRole="header" style={[t.type.titleSmall, { color: c.onSurface, paddingTop: t.space.sm }]}>
              {item.title}
            </Text>
          ) : (
            <SaleCard sale={item.sale} onOpen={onOpenOrder} />
          )
        }
        ListEmptyComponent={<EmptyRow text="Немає продажів у цьому стані." />}
        onEndReached={() => loadMore()}
        onEndReachedThreshold={0.5}
        ListFooterComponent={
          load.more === 'loading' ? (
            <ActivityIndicator accessibilityLabel="Завантажуємо" color={c.primary} />
          ) : load.more === 'failed' ? (
            <View style={[styles.retry, { gap: t.space.xs }]}>
              <Text style={[t.type.bodyMedium, styles.retryText, { color: c.onSurfaceVariant }]}>Не вдалося завантажити ще.</Text>
              <AppButton variant="text" size="medium" icon="refresh" label="Спробувати ще раз" onPress={() => loadMore(true)} />
            </View>
          ) : undefined
        }
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  row: { flexDirection: 'row', alignItems: 'center' },
  top: { flexDirection: 'row', alignItems: 'flex-start' },
  stretch: { alignItems: 'stretch' },
  start: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-start' },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingBottom: 160 },
  retry: { alignItems: 'center' },
  retryText: { textAlign: 'center' },
});
