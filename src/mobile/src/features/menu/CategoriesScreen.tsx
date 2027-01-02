import { useEffect, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Icon } from '../../components/icons/Icon';
import { AppButton, EmptyState, Toast, TopBar } from '../../components/ui';
import { plural } from '../../data/format';
import { MenuError, menuLoadError, type Category, type MenuErrorCode, type MenuService } from '../../data/menu';
import { opacity, useTheme } from '../../theme';

type Row = Category & { count: number };
type Load = { state: 'loading' } | { state: 'error'; code: MenuErrorCode } | { state: 'ready'; rows: Row[] };

/** Другий рядок картки категорії: «Порожня», «1 позиція», «2 позиції», «5 позицій». */
export function itemsLabel(count: number): string {
  return count === 0 ? 'Порожня' : `${String(count)} ${plural(count, ['позиція', 'позиції', 'позицій'])}`;
}

/**
 * «Категорії меню» (кадр Figma 51): окремі картки на тлі екрана — назва title/medium, кількість позицій body/medium
 * `on-surface-variant`, шеврон; «Додати категорію» — кнопка з обведенням у кінці списку.
 * `notice` — сповіщення після дії на попередньому екрані («Категорію видалено.»).
 */
export function CategoriesScreen({ service, onBack, onOpen, onAdd, notice }: { service: MenuService; onBack: () => void; onOpen: (id: string) => void; onAdd: () => void; notice?: string }) {
  const t = useTheme();
  const c = t.colors;
  const [load, setLoad] = useState<Load>({ state: 'loading' });
  const [reloadKey, setReloadKey] = useState(0);
  const [toast, setToast] = useState(notice ?? null);

  useEffect(() => {
    let alive = true;
    Promise.all([service.categories(), service.list()]).then(
      ([categories, items]) => alive && setLoad({ state: 'ready', rows: categories.map((cat) => ({ ...cat, count: items.filter((i) => i.category_id === cat.id).length })) }),
      (e: unknown) => alive && setLoad({ state: 'error', code: e instanceof MenuError ? e.code : 'NETWORK' }),
    );
    return () => {
      alive = false;
    };
  }, [service, reloadKey]);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 5000);
    return () => clearTimeout(timer);
  }, [toast]);

  let body: React.ReactNode;
  if (load.state === 'loading') {
    body = (
      <View style={styles.center}>
        <ActivityIndicator accessibilityLabel="Завантажуємо" color={c.primary} size="large" />
      </View>
    );
  } else if (load.state === 'error') {
    const problem = menuLoadError(load.code, 'Не вдалося завантажити категорії. Перевірте звʼязок і спробуйте ще раз.');
    body = (
      <View style={styles.center}>
        <EmptyState icon={problem.icon} title={problem.title} text={problem.text} actionLabel="Спробувати ще раз" onAction={() => { setLoad({ state: 'loading' }); setReloadKey((k) => k + 1); }} />
      </View>
    );
  } else {
    body = (
      <FlatList
        data={load.rows}
        keyExtractor={(r) => r.id}
        ItemSeparatorComponent={() => <View style={{ height: t.space.sm }} />}
        renderItem={({ item }) => (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${item.name}, ${itemsLabel(item.count)}`}
            onPress={() => onOpen(item.id)}
            style={({ pressed }) => [styles.row, { backgroundColor: c.card, borderRadius: t.radius.card, padding: t.space.md, gap: t.space.md, minHeight: t.size.touchMin, opacity: pressed ? opacity.pressed : 1 }]}
          >
            <View style={[styles.text, { gap: t.space.xs }]}>
              <Text style={[t.type.titleMedium, { color: c.onSurface }]}>{item.name}</Text>
              <Text style={[t.type.bodyMedium, { color: c.onSurfaceVariant }]}>{itemsLabel(item.count)}</Text>
            </View>
            <Icon name="chevron_right" color={c.onSurfaceVariant} />
          </Pressable>
        )}
        ListFooterComponent={
          <View style={{ marginTop: t.space.sm }}>
            <AppButton variant="outlined" icon="add" label="Додати категорію" onPress={onAdd} />
          </View>
        }
        contentContainerStyle={{ paddingHorizontal: t.space.lg, paddingTop: t.space.lg, paddingBottom: t.space['2xl'] }}
      />
    );
  }

  return (
    <SafeAreaView style={[styles.flex, { backgroundColor: c.screen }]}>
      <TopBar title="Категорії меню" onBack={onBack} />
      {body}
      {toast ? (
        <View pointerEvents="box-none" style={[styles.footer, { paddingHorizontal: t.space.lg, bottom: t.space.xl }]}>
          <Toast text={toast} />
        </View>
      ) : null}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  row: { flexDirection: 'row', alignItems: 'center' },
  text: { flex: 1 },
  footer: { position: 'absolute', left: 0, right: 0 },
});
