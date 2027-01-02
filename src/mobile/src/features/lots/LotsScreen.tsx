import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, FlatList, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { filterByName } from '../../data/search';
import { LotError, type LotsService, type StaffLot, type VenueLotStatus } from '../../data/types';
import { useTheme } from '../../theme';
import { useBottomNavInset } from '../../components/ui/BottomNav';
import { AppButton, Banner, EmptyState, LotCard, ScreenHeader, SegmentTabs, Toast } from '../../components/ui';
import { ConnectionBanner } from '../offline/ConnectionBanner';

type Tab = Extract<VenueLotStatus, 'active' | 'draft' | 'sold_out'>;
type Load = { state: 'loading' } | { state: 'error' } | { state: 'ready'; lots: StaffLot[] };

export interface LotsScreenProps {
  service: LotsService;
  /** Лот, щойно опублікований на іншому екрані: показуємо сповіщення зі «Скасувати». */
  publishedLotId?: string;
  /** Скільки лотів щойно опубліковано разом (без скасування). */
  publishedCount?: number;
  /** Сповіщення після дії на іншому екрані («Чернетку видалено.»). */
  notice?: string;
  initialTab?: 'active' | 'draft' | 'sold_out';
  onOpenLot?: (lotId: string) => void;
  /** «Новий сюрприз» — останній рядок «Активних» і «Чернеток» та дія порожнього стану (PRD 4.15.3). */
  onNewSurprise?: () => void;
  /** Сюрприз відкривається у своєму майстрі, а не в редакторі звичайного лота. */
  onOpenSurprise?: (lotId: string) => void;
  /** Відступ знизу під висячу навігацію. */
  bottomInset?: number;
}

const EMPTY_TEXT: Record<Tab, [string, string]> = {
  active: ['Активних лотів немає', 'Сфотографуйте вітрину наприкінці зміни — чернетки лотів складуться самі.'],
  draft: ['Чернеток немає', 'Чернетки зʼявляються після фото вітрини.'],
  sold_out: ['Розпроданих лотів немає', 'Тут будуть лоти, які вже купили повністю.'],
};

const nameKey = (name: string) => name.trim().toLocaleLowerCase('uk');

/** Скільки тримається повідомлення з «Скасувати»: 10 с — касир із зайнятими руками встигне (П12, WCAG 2.2.1). */
export const UNDO_MS = 10_000;

export function LotsScreen({ service, publishedLotId, publishedCount, notice, initialTab = 'active', onOpenLot, onNewSurprise, onOpenSurprise, bottomInset: bottomInsetProp }: LotsScreenProps) {
  const navInset = useBottomNavInset();
  const bottomInset = bottomInsetProp ?? navInset;
  const t = useTheme();
  const c = t.colors;
  const [tab, setTab] = useState<Tab>(initialTab);
  const [load, setLoad] = useState<Load>({ state: 'loading' });
  const [counts, setCounts] = useState<Record<VenueLotStatus, number> | null>(null);
  const [toastFor, setToastFor] = useState<string | undefined>(publishedLotId);
  const [bulkToast, setBulkToast] = useState(Boolean(publishedCount));
  const [undoProblem, setUndoProblem] = useState<string | null>(null);
  const [noticeToast, setNoticeToast] = useState(notice ?? null);

  const [reloadKey, setReloadKey] = useState(0);
  // null — пошук закритий; рядок — пошук відкритий (може бути порожнім).
  const [query, setQuery] = useState<string | null>(null);
  const searching = query !== null;
  const shown = useMemo(() => (load.state === 'ready' ? filterByName(load.lots, query ?? '') : []), [load, query]);

  useEffect(() => {
    let cancelled = false;
    Promise.all([service.list(tab), service.counts()])
      .then(([lots, n]) => {
        if (cancelled) return;
        setLoad({ state: 'ready', lots });
        setCounts(n);
      })
      .catch(() => {
        if (!cancelled) setLoad({ state: 'error' });
      });
    return () => {
      cancelled = true;
    };
  }, [service, tab, reloadKey]);

  const reload = () => {
    setLoad({ state: 'loading' });
    setReloadKey((k) => k + 1);
  };

  const changeTab = (next: Tab) => {
    if (next === tab) return;
    setLoad({ state: 'loading' });
    setTab(next);
  };

  useEffect(() => {
    if (!toastFor && !bulkToast && !undoProblem && !noticeToast) return;
    const timer = setTimeout(() => {
      setToastFor(undefined);
      setBulkToast(false);
      setUndoProblem(null);
      setNoticeToast(null);
    }, UNDO_MS);
    return () => clearTimeout(timer);
  }, [toastFor, bulkToast, undoProblem, noticeToast]);

  const undo = async () => {
    if (!toastFor) return;
    const id = toastFor;
    setToastFor(undefined);
    try {
      await service.unpublish(id);
    } catch (e) {
      setUndoProblem(e instanceof LotError && e.code === 'LOT_HAS_ORDERS'
        ? 'Лот уже купують — його можна лише зняти з продажу'
        : 'Не вдалося скасувати. Перевірте звʼязок і спробуйте ще раз.');
    }
    reload();
  };

  // Сюрприз — у майстрі сюрпризу (чернетка й опублікований, PRD 4.13.7); звичайний лот — у редакторі лота
  // (чернетка й опублікований: деталі й «Знижувати до закриття», рішення Марії 2026-12-29).
  const openHandler = (lot: StaffLot) => {
    if (lot.is_surprise) return onOpenSurprise && (lot.status === 'draft' || lot.status === 'active') ? () => onOpenSurprise(lot.id) : undefined;
    return (lot.status === 'draft' || lot.status === 'active') && onOpenLot ? () => onOpenLot(lot.id) : undefined;
  };

  // Кнопка дизайн-системи «Button» (Outlined, «+»), як «Додати позицію вручну» в «Меню»; на «Розпроданих» її немає.
  const surpriseButton =
    onNewSurprise && tab !== 'sold_out' ? <AppButton variant="outlined" icon="add" label="Новий сюрприз" onPress={onNewSurprise} /> : null;

  const label = (name: string, n?: number) => (n ? `${name} · ${n}` : name);
  const tabs = [
    { value: 'active' as const, label: label('Активні', counts?.active) },
    { value: 'draft' as const, label: label('Чернетки', counts?.draft) },
    { value: 'sold_out' as const, label: label('Розпродані', counts?.sold_out) },
  ];

  // П9: дві чернетки з однаковою назвою (стара й нова з фото) — позначаємо обидві, щоб касир помітив дубль.
  const draftNames = load.state === 'ready' ? load.lots.filter((l) => l.status === 'draft').map((l) => nameKey(l.name)) : [];
  const duplicateNames = new Set(draftNames.filter((n, i) => draftNames.indexOf(n) !== i));

  return (
    <SafeAreaView edges={['top']} style={[styles.flex, { backgroundColor: c.screen }]}>
      <ScreenHeader
        title="Лоти"
        action={{ icon: 'search', label: 'Пошук лотів', onPress: () => setQuery('') }}
        search={searching ? { value: query, onChangeText: setQuery, label: 'Пошук лотів', onClose: () => setQuery(null) } : undefined}
      />
      <ConnectionBanner />
      <View style={{ paddingHorizontal: t.space.lg, paddingBottom: t.space.lg }}>
        <SegmentTabs items={tabs} value={tab} onChange={changeTab} />
      </View>

      {load.state === 'loading' ? (
        <View style={styles.center}>
          <ActivityIndicator accessibilityLabel="Завантажуємо" color={c.primary} size="large" />
          <Text style={[t.type.bodyMedium, { color: c.onSurfaceVariant, marginTop: t.space.lg }]}>Завантажуємо лоти…</Text>
        </View>
      ) : load.state === 'error' ? (
        <View style={styles.center}>
          <EmptyState icon="cloud_off" title="Немає звʼязку" text="Не вдалося завантажити лоти. Перевірте звʼязок і спробуйте ще раз." actionLabel="Спробувати ще раз" onAction={reload} />
        </View>
      ) : (
        <FlatList
          data={shown}
          keyExtractor={(l) => l.id}
          renderItem={({ item }) => <LotCard lot={item} showSurpriseTag={item.is_surprise === true} duplicate={item.status === 'draft' && duplicateNames.has(nameKey(item.name))} onPress={openHandler(item)} />}
          ItemSeparatorComponent={() => <View style={{ height: t.space.sm }} />}
          ListHeaderComponent={
            tab === 'draft' && load.lots.length > 0 && !searching ? (
              <View style={{ marginBottom: t.space.lg }}>
                <Banner kind="info" icon="photo_camera" text="Чернетки з фото вітрини. Перевірте назву, кількість і ціну — і публікуйте." />
              </View>
            ) : undefined
          }
          ListEmptyComponent={
            <View style={styles.emptyWrap}>
              {searching && query.trim() && load.lots.length > 0 ? (
                <EmptyState
                  icon="search"
                  title="Нічого не знайдено"
                  text="Перевірте назву або спробуйте коротше слово."
                  actions={
                    <AppButton variant="tonal" size="medium" label="Очистити пошук" onPress={() => setQuery('')} />
                  }
                />
              ) : (
                <EmptyState icon="sell" title={EMPTY_TEXT[tab][0]} text={EMPTY_TEXT[tab][1]} actions={surpriseButton ?? undefined} />
              )}
            </View>
          }
          ListFooterComponent={shown.length > 0 && surpriseButton ? <View style={{ marginTop: t.space.sm }}>{surpriseButton}</View> : undefined}
          contentContainerStyle={[styles.list, { paddingHorizontal: t.space.lg, paddingBottom: bottomInset }]}
        />
      )}

      <View testID="lots-footer" pointerEvents="box-none" style={[styles.footer, { bottom: bottomInset, paddingHorizontal: t.space.lg, gap: t.space.sm }]}>
        {toastFor ? <Toast text="Лот опубліковано" actionLabel="Скасувати" onAction={undo} /> : null}
        {bulkToast && publishedCount ? <Toast text={`Опубліковано лотів: ${publishedCount}`} /> : null}
        {undoProblem ? <Toast icon="info" text={undoProblem} /> : null}
        {noticeToast ? <Toast text={noticeToast} /> : null}
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingBottom: 160 },
  list: { flexGrow: 1 },
  emptyWrap: { flex: 1, justifyContent: 'center', paddingTop: 48 },
  footer: { position: 'absolute', left: 0, right: 0 },
});
