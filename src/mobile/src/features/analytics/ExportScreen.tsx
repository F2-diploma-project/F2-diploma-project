import { useEffect, useState } from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg';
import { Icon } from '../../components/icons/Icon';
import { AppButton, Banner, EmptyState, SegmentTabs, TopBar } from '../../components/ui';
import { parseCsv, type AnalyticsService } from '../../data/analytics';
import { plural } from '../../data/format';
import { size, useTheme } from '../../theme';
import { dateRange, EXPORT_PERIODS, ledgerRange, shortDayMonth, type LedgerPeriod } from './ledger';
import { shareCsv } from './shareCsv';

/** Ширини колонок таблиці — у порядку колонок файла: Дата, Час, Тип, Позиція, Кількість, Ціна, Сума, Видано. */
const WIDTHS = [76, 40, 72, 112, 64, 60, 64, 52];
const RIGHT = new Set([4, 5, 6]);
/** Колонка «Точка» спільного експорту мережі. */
const VENUE_WIDTH = 140;
/** Ширина затінення біля правого краю таблиці: видно, що далі є ще колонки (П11). */
const FADE = 24;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

type Load = { state: 'loading' } | { state: 'error' } | { state: 'ready'; csv: string; rows: string[][]; from: string; to: string };

const systemNow = () => new Date();

/**
 * «Експорт для бухгалтера» (рішення Марії 2026-12-21): уся таблиця файла з усіма колонками, гортається вбік,
 * кнопка «Поділитися файлом» закріплена внизу. Таблиця — розібраний той самий файл, що піде бухгалтеру.
 */
export function ExportScreen({
  service,
  onBack,
  now = systemNow,
  share = shareCsv,
  filePrefix = 'sales',
  venueColumn = false,
}: {
  service: Pick<AnalyticsService, 'exportCsv'>;
  /** Початок назви файлу: `sales` у точці, `network-sales` — спільний експорт мережі (PRD 7). */
  filePrefix?: string;
  /** Перша колонка — «Точка» (спільний експорт мережі). */
  venueColumn?: boolean;
  onBack: () => void;
  now?: () => Date;
  share?: (filename: string, csv: string) => Promise<void>;
}) {
  const t = useTheme();
  const c = t.colors;
  const [period, setPeriod] = useState<LedgerPeriod>('week');
  const [load, setLoad] = useState<Load>({ state: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const [sharing, setSharing] = useState(false);
  const [shareFailed, setShareFailed] = useState(false);
  const [tableEnd, setTableEnd] = useState(false);

  useEffect(() => {
    let alive = true;
    const { from, to } = ledgerRange(period, now());
    service.exportCsv(from, to).then(
      (csv) => alive && setLoad({ state: 'ready', csv, rows: parseCsv(csv), from, to }),
      () => alive && setLoad({ state: 'error' }),
    );
    return () => {
      alive = false;
    };
  }, [service, period, now, attempt]);

  const ready = load.state === 'ready' ? load : null;
  const dataRows = ready ? ready.rows.length - 1 : 0;

  /** Новий період чи повтор: показати завантаження й попросити файл заново. */
  const change = (apply: () => void) => {
    setLoad({ state: 'loading' });
    setShareFailed(false);
    apply();
  };

  const onShare = async () => {
    if (!ready) return;
    setSharing(true);
    setShareFailed(false);
    try {
      await share(`${filePrefix}-${ready.from}-${ready.to}.csv`, ready.csv);
    } catch {
      setShareFailed(true);
    } finally {
      setSharing(false);
    }
  };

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
        <EmptyState icon="cloud_off" title="Немає звʼязку" text="Не вдалося підготувати файл. Перевірте звʼязок і спробуйте ще раз." actionLabel="Спробувати ще раз" onAction={() => change(() => setAttempt((n) => n + 1))} />
      </View>
    );
  } else if (dataRows <= 0) {
    body = (
      <View style={styles.center}>
        <EmptyState icon="receipt_long" title="Немає що вивантажити" text="За цей період немає ні продажів, ні непроданого." />
      </View>
    );
  } else {
    const [head, ...rows] = load.rows;
    const shift = venueColumn ? 1 : 0;
    const cell = (text: string, i: number, header: boolean) => (
      <Text
        key={i}
        style={[
          header ? t.type.labelMedium : t.type.bodyMedium,
          { width: venueColumn && i === 0 ? VENUE_WIDTH : (WIDTHS[i - shift] ?? 64), textAlign: RIGHT.has(i - shift) ? 'right' : 'left', color: header ? c.onSurfaceVariant : c.onSurface },
        ]}
      >
        {text}
      </Text>
    );
    body = (
      <ScrollView contentContainerStyle={{ paddingHorizontal: t.space.lg, paddingBottom: t.space.lg, gap: t.space.lg }}>
        {shareFailed ? <Banner kind="error" icon="error" text="Не вдалося поділитися файлом. Спробуйте ще раз." /> : null}
        <View style={{ backgroundColor: c.card, borderRadius: t.radius.card, padding: t.space.md, gap: t.space.md }}>
          <View style={[styles.row, { gap: t.space.md }]}>
            <View style={[styles.plate, { backgroundColor: c.primaryContainer, borderRadius: t.radius.md }]}>
              <Icon name="receipt_long" color={c.primary} size={t.size.iconSm} />
            </View>
            <View style={styles.flex}>
              <Text style={[t.type.titleMedium, { color: c.onSurface }]}>Продажі й непродане</Text>
              <Text style={[t.type.bodyMedium, { color: c.onSurfaceVariant }]}>{`${dateRange(load.from, load.to)} · ${dataRows} ${plural(dataRows, ['рядок', 'рядки', 'рядків'])}`}</Text>
            </View>
          </View>
          <View style={{ borderWidth: 1, borderColor: c.outlineVariant, borderRadius: t.radius.md, overflow: 'hidden' }}>
            <ScrollView
              horizontal
              accessibilityLabel="Таблиця файла, гортається вбік"
              scrollEventThrottle={64}
              onScroll={({ nativeEvent: e }) => setTableEnd(e.contentOffset.x + e.layoutMeasurement.width >= e.contentSize.width - 1)}
            >
              <View style={{ paddingHorizontal: t.space.md }}>
                <View testID="table-head" style={[styles.row, { gap: t.space.sm, paddingVertical: t.space.sm }]}>
                  {head.map((text, i) => cell(text, i, true))}
                </View>
                {rows.map((row, r) => (
                  <View key={r} testID="table-row" style={[styles.row, { gap: t.space.sm, paddingVertical: t.space.sm, borderTopWidth: 1, borderTopColor: c.outlineVariant }]}>
                    {row.map((text, i) => cell(i === 0 && ISO_DATE.test(text) ? shortDayMonth(text) : text, i, false))}
                  </View>
                ))}
              </View>
            </ScrollView>
            {tableEnd ? null : (
              <View testID="table-fade" pointerEvents="none" style={[styles.fade, { width: FADE }]}>
                <Svg width={FADE} height="100%">
                  <Defs>
                    <LinearGradient id="table-fade" x1="0" y1="0" x2="1" y2="0">
                      <Stop offset="0" stopColor={c.card} stopOpacity={0} />
                      <Stop offset="1" stopColor={c.card} stopOpacity={1} />
                    </LinearGradient>
                  </Defs>
                  <Rect width={FADE} height="100%" fill="url(#table-fade)" />
                </Svg>
              </View>
            )}
          </View>
        </View>
      </ScrollView>
    );
  }

  return (
    <SafeAreaView edges={['top', 'bottom']} style={[styles.flex, { backgroundColor: c.screen }]}>
      <TopBar title="Експорт для бухгалтера" onBack={onBack} />
      <View style={{ paddingHorizontal: t.space.lg, paddingBottom: t.space.lg }}>
        <SegmentTabs items={EXPORT_PERIODS} value={period} onChange={(next) => next !== period && change(() => setPeriod(next))} />
      </View>
      {body}
      {ready && dataRows > 0 ? (
        <View style={{ paddingHorizontal: t.space.lg, paddingTop: t.space.lg, paddingBottom: t.space.xl }}>
          <AppButton label="Поділитися файлом" onPress={onShare} loading={sharing} disabled={sharing} />
        </View>
      ) : null}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  row: { flexDirection: 'row', alignItems: 'center' },
  plate: { width: size.plate, height: size.plate, alignItems: 'center', justifyContent: 'center' },
  fade: { position: 'absolute', top: 0, right: 0, bottom: 0 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingBottom: 160 },
});
