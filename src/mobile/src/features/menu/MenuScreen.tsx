import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, FlatList, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useBottomNavInset } from '../../components/ui/BottomNav';
import { AppButton, Banner, EmptyRow, EmptyState, FilterChip, ScreenHeader, Toast } from '../../components/ui';
import { filterByName } from '../../data/search';
import { MenuError, menuLoadError, type Category, type MenuErrorCode, type MenuItem, type MenuService } from '../../data/menu';
import { posStatus, type PosService, type PosStatus } from '../../data/pos';
import { space, useTheme } from '../../theme';
import { MenuItemCard } from './MenuItemCard';
import { ConnectionBanner } from '../offline/ConnectionBanner';

type Load = { state: 'loading' } | { state: 'error'; code: MenuErrorCode } | { state: 'ready'; items: MenuItem[]; categories: Category[]; pos: PosStatus };

export interface MenuScreenProps {
  service: MenuService;
  /** Стан каси — окремо від меню: каса поки лише на заглушці. */
  posService: PosService;
  onOpenItem: (id: string) => void;
  onAddManual: () => void;
  onConnectPos: () => void;
  /** «Керувати категоріями» — кнопка в кінці списку після «Додати позицію вручну» (кадр Figma 50). */
  onManageCategories?: () => void;
  /** Сповіщення після дії на попередньому екрані («Позицію видалено.»). */
  notice?: string;
}

const ALL = 'all';

/** «Меню» адміністратора: фільтри-категорії закріплені під шапкою, прокручується лише список. */
export function MenuScreen({ service, posService, onOpenItem, onAddManual, onConnectPos, onManageCategories, notice }: MenuScreenProps) {
  const t = useTheme();
  const c = t.colors;
  const bottomInset = useBottomNavInset();
  const [load, setLoad] = useState<Load>({ state: 'loading' });
  const [category, setCategory] = useState(ALL);
  const [reloadKey, setReloadKey] = useState(0);
  // null — пошук закритий; рядок — пошук відкритий (може бути порожнім).
  const [query, setQuery] = useState<string | null>(null);
  const [toast, setToast] = useState(notice ?? null);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 5000);
    return () => clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    let alive = true;
    // Список беремо цілком (як `GET /menu-items` без фільтра) і фільтруємо на місці — перемикання категорій без очікування.
    Promise.all([service.list(), service.categories(), posStatus(posService)]).then(
      ([items, categories, pos]) => alive && setLoad({ state: 'ready', items, categories, pos }),
      (e: unknown) => alive && setLoad({ state: 'error', code: e instanceof MenuError ? e.code : 'NETWORK' }),
    );
    return () => {
      alive = false;
    };
  }, [service, posService, reloadKey]);

  const visible = useMemo(() => (load.state === 'ready' ? filterByName(load.items.filter((i) => category === ALL || i.category_id === category), query ?? '') : []), [load, category, query]);

  const addButton = <AppButton variant="outlined" icon="add" label="Додати позицію вручну" onPress={onAddManual} />;

  let body: React.ReactNode;
  if (load.state === 'loading') {
    body = (
      <View style={styles.center}>
        <ActivityIndicator accessibilityLabel="Завантажуємо" color={c.primary} size="large" />
        <Text style={[t.type.bodyMedium, { color: c.onSurfaceVariant, marginTop: t.space.lg }]}>Завантажуємо меню…</Text>
      </View>
    );
  } else if (load.state === 'error') {
    const problem = menuLoadError(load.code, 'Не вдалося завантажити меню. Перевірте звʼязок і спробуйте ще раз.');
    body = (
      <View style={styles.center}>
        <EmptyState icon={problem.icon} title={problem.title} text={problem.text} actionLabel="Спробувати ще раз" onAction={() => { setLoad({ state: 'loading' }); setReloadKey((k) => k + 1); }} />
      </View>
    );
  } else if (load.items.length === 0) {
    body = (
      <View style={styles.center}>
        <EmptyState
          icon="calculate"
          title="Меню ще порожнє"
          text={load.pos.connected ? `Позиції з каси ${load.pos.provider ?? ''} зʼявляться після найближчого імпорту. Або додайте їх вручну.` : 'Підключіть касу Poster або Syrve — меню й залишки імпортуються самі. Або додайте позиції вручну.'}
          actions={
            <>
              {!load.pos.connected ? (
                <AppButton icon="link" label="Підключити касу" onPress={onConnectPos} />
              ) : null}
              {addButton}
            </>
          }
        />
      </View>
    );
  } else {
    const pos = load.pos;
    body = (
      <>
        {/* Відступ фільтри → банер 16, як вкладки → список на інших екранах. Він — назовні прокрутки:
            нижній відступ усередині горизонтального ScrollView у вебі губиться. */}
        <ScrollView testID="menu-filters" horizontal showsHorizontalScrollIndicator={false} style={[styles.chipsBar, { marginBottom: t.space.lg }]} contentContainerStyle={{ paddingHorizontal: t.space.lg, gap: t.space.sm }} accessibilityRole="radiogroup">
          <FilterChip role="radio" label="Усе" selected={category === ALL} onPress={() => setCategory(ALL)} />
          {load.categories.map((cat) => (
            <FilterChip key={cat.id} role="radio" label={cat.name} selected={category === cat.id} onPress={() => setCategory(cat.id)} />
          ))}
        </ScrollView>
        <FlatList
          data={visible}
          keyExtractor={(i) => i.id}
          renderItem={({ item }) => <MenuItemCard item={item} onPress={() => onOpenItem(item.id)} />}
          ItemSeparatorComponent={() => <View style={{ height: t.space.sm }} />}
          ListHeaderComponent={
            pos.connected && query === null ? (
              <View style={{ marginBottom: t.space.lg }}>
                <Banner kind="info" icon="calculate" text={`Меню й залишки імпортуються з каси ${pos.provider ?? ''}. Назву й ціну змінюйте в касі, алергени — тут.`} />
              </View>
            ) : undefined
          }
          ListEmptyComponent={
            query?.trim() ? (
              <View style={styles.emptyWrap}>
                <EmptyState
                  icon="search"
                  title="Нічого не знайдено"
                  text="Перевірте назву або спробуйте коротше слово."
                  actions={
                    <AppButton variant="tonal" size="medium" label="Очистити пошук" onPress={() => setQuery('')} />
                  }
                />
              </View>
            ) : (
              <EmptyRow text="У цій категорії ще немає позицій." />
            )
          }
          ListFooterComponent={
            <View style={{ marginTop: t.space.sm, gap: t.space.sm }}>
              {addButton}
              {onManageCategories ? <AppButton variant="outlined" icon="category" label="Керувати категоріями" onPress={onManageCategories} /> : null}
            </View>
          }
          contentContainerStyle={{ paddingHorizontal: t.space.lg, paddingBottom: bottomInset }}
        />
      </>
    );
  }

  const hasItems = load.state === 'ready' && load.items.length > 0;
  return (
    <SafeAreaView edges={['top']} style={[styles.flex, { backgroundColor: c.screen }]}>
      <ScreenHeader
        title="Меню"
        action={hasItems ? { icon: 'search', label: 'Пошук у меню', onPress: () => setQuery('') } : undefined}
        search={hasItems && query !== null ? { value: query, onChangeText: setQuery, label: 'Пошук у меню', onClose: () => setQuery(null) } : undefined}
      />
      <ConnectionBanner />
      {body}
      {toast ? (
        <View pointerEvents="box-none" style={[styles.footer, { bottom: bottomInset, paddingHorizontal: t.space.lg }]}>
          <Toast text={toast} />
        </View>
      ) : null}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingBottom: 160 },
  // flexShrink 0: інакше список під фільтрами стискає ряд чипів і обрізає їх знизу.
  chipsBar: { flexGrow: 0, flexShrink: 0 },
  emptyWrap: { paddingTop: space.xl },
  footer: { position: 'absolute', left: 0, right: 0 },
});
