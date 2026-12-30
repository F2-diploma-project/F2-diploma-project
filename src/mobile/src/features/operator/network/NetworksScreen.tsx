import { useEffect, useState } from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, View } from 'react-native';
import { AppButton, EmptyState } from '../../../components/ui';
import { useBottomNavInset } from '../../../components/ui/BottomNav';
import { plural } from '../../../data/format';
import type { NetworkListItem, OperatorNetworkService } from '../../../data/network';
import { useTheme } from '../../../theme';
import { SettingsRow } from '../../profile/SettingsRow';

type Load = { state: 'loading' } | { state: 'error' } | { state: 'ready'; list: NetworkListItem[] };

const counts = (n: NetworkListItem) =>
  `${n.venues_count} ${plural(n.venues_count, ['точка', 'точки', 'точок'])} · ${n.owners_count} ${plural(n.owners_count, ['власник', 'власники', 'власників'])}`;

/** Вкладка «Мережі» на «Закладах» оператора (PRD 7): мережі закладів і «Нова мережа». */
export function NetworksScreen({ service, onAdd, onOpen }: { service: OperatorNetworkService; onAdd: () => void; onOpen: (id: string) => void }) {
  const t = useTheme();
  const c = t.colors;
  const inset = useBottomNavInset();
  const [load, setLoad] = useState<Load>({ state: 'loading' });
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let alive = true;
    service.list().then(
      (list) => alive && setLoad({ state: 'ready', list }),
      () => alive && setLoad({ state: 'error' }),
    );
    return () => {
      alive = false;
    };
  }, [service, reloadKey]);

  if (load.state === 'loading') {
    return (
      <View style={[styles.flex, styles.center]}>
        <ActivityIndicator accessibilityLabel="Завантажуємо" color={c.primary} />
      </View>
    );
  }
  if (load.state === 'error') {
    return (
      <View style={[styles.flex, styles.center]}>
        <EmptyState
          icon="cloud_off"
          tone="error"
          title="Не вдалося завантажити мережі"
          text="Перевірте звʼязок і спробуйте ще раз."
          actionLabel="Спробувати ще раз"
          onAction={() => {
            setLoad({ state: 'loading' });
            setReloadKey((k) => k + 1);
          }}
        />
      </View>
    );
  }
  if (load.list.length === 0) {
    return (
      <View style={[styles.flex, styles.center, { paddingBottom: inset }]}>
        <EmptyState
          icon="storefront"
          title="Мереж ще немає"
          text="Створіть мережу, щоб власник кількох закладів бачив їх разом."
          actions={<AppButton icon="add" label="Нова мережа" onPress={onAdd} />}
        />
      </View>
    );
  }
  return (
    <>
      <ScrollView contentContainerStyle={{ paddingHorizontal: t.space.lg, paddingBottom: inset + t.size.buttonHeight + t.space.md, gap: t.space.sm }}>
        {load.list.map((n) => (
          <View key={n.id} testID="network-row" style={{ backgroundColor: c.card, borderRadius: t.radius.card, paddingVertical: t.space.xs }}>
            <SettingsRow icon="storefront" title={n.name} subtitle={counts(n)} onPress={() => onOpen(n.id)} />
          </View>
        ))}
      </ScrollView>
      <View pointerEvents="box-none" style={[styles.footer, { bottom: inset, paddingHorizontal: t.space.lg }]}>
        <AppButton icon="add" label="Нова мережа" onPress={onAdd} />
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  center: { alignItems: 'center', justifyContent: 'center' },
  footer: { position: 'absolute', left: 0, right: 0 },
});
