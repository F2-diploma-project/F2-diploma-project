import { useEffect, useState } from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Button, Dialog, Portal, Switch } from 'react-native-paper';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Icon } from '../../components/icons/Icon';
import { Banner, EmptyState, Toast, TopBar } from '../../components/ui';
import { isAnonymized, type Staff, type StaffService } from '../../data/staff';
import { useTheme } from '../../theme';
import { StaffCard } from './StaffCard';

type Load = { state: 'loading' } | { state: 'ready'; list: Staff[] } | { state: 'error' };

/** «Персонал» адміністратора (Figma «14–16, 19»): касири закладу, вимкнення й увімкнення, «Додати касира». */
export function StaffScreen({ service, added, onBack, onAdd, onOpen }: {
  service: StaffService;
  /** Ім'я щойно доданого касира — для сповіщення. */
  added?: string | null;
  onBack: () => void;
  onAdd: () => void;
  onOpen: (staffId: string) => void;
}) {
  const t = useTheme();
  const c = t.colors;
  const [load, setLoad] = useState<Load>({ state: 'loading' });
  const [confirm, setConfirm] = useState<Staff | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(added ? `Касира «${added}» додано` : null);

  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let alive = true;
    service.list().then(
      (all) => alive && setLoad({ state: 'ready', list: all.filter((s) => s.role === 'cashier') }),
      () => alive && setLoad({ state: 'error' }),
    );
    return () => {
      alive = false;
    };
  }, [service, reloadKey]);

  const retry = () => {
    setLoad({ state: 'loading' });
    setReloadKey((k) => k + 1);
  };

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 5000);
    return () => clearTimeout(timer);
  }, [toast]);

  const setActive = async (s: Staff, is_active: boolean) => {
    setConfirm(null);
    setProblem(null);
    setBusyId(s.id);
    try {
      const updated = await service.update(s.id, { is_active });
      setLoad((l) => (l.state === 'ready' ? { ...l, list: l.list.map((x) => (x.id === updated.id ? updated : x)) } : l));
    } catch {
      setProblem('Не вдалося змінити доступ. Перевірте звʼязок і спробуйте ще раз.');
    } finally {
      setBusyId(null);
    }
  };

  const addButton = (
    <Button mode="outlined" onPress={onAdd} accessibilityLabel="Додати касира" icon={({ color }) => <Icon name="add" color={color} size={20} />} style={{ borderRadius: t.radius.full }} contentStyle={{ height: t.size.touchMin }} labelStyle={t.type.labelLarge}>
      Додати касира
    </Button>
  );

  let body: React.ReactNode;
  if (load.state === 'loading') {
    body = (
      <View style={[styles.flex, styles.center]}>
        <ActivityIndicator color={c.primary} />
      </View>
    );
  } else if (load.state === 'error') {
    body = (
      <View style={[styles.flex, styles.center]}>
        <EmptyState icon="cloud_off" tone="error" title="Не вдалося завантажити персонал" text="Перевірте звʼязок і спробуйте ще раз." actionLabel="Спробувати ще раз" onAction={retry} />
      </View>
    );
  } else if (load.list.length === 0) {
    body = (
      <View style={[styles.flex, styles.center, { paddingBottom: t.space['2xl'] * 3 }]}>
        <EmptyState
          icon="group"
          title="Ще немає касирів"
          text="Додайте касира — він увійде в застосунок зі своїм логіном і тимчасовим паролем."
          actions={
            <Button mode="contained" onPress={onAdd} accessibilityLabel="Додати касира" icon={({ color }) => <Icon name="add" color={color} size={20} />} style={{ borderRadius: t.radius.full }} contentStyle={{ height: t.size.touchMin }} labelStyle={t.type.labelLarge}>
              Додати касира
            </Button>
          }
        />
      </View>
    );
  } else {
    body = (
      <ScrollView contentContainerStyle={{ paddingHorizontal: t.space.lg, paddingBottom: t.space['2xl'] * 3, gap: t.space.sm }}>
        {problem ? <Banner kind="error" icon="error" text={problem} /> : null}
        {load.list.map((s) => (
          <StaffCard
            key={s.id}
            staff={s}
            onPress={() => onOpen(s.id)}
            trailing={
              isAnonymized(s) ? null : (
                <Switch
                  value={s.is_active}
                  disabled={busyId === s.id}
                  onValueChange={(next) => (next ? setActive(s, true) : setConfirm(s))}
                  color={c.primary}
                  accessibilityLabel={`${s.display_name} може входити`}
                />
              )
            }
          />
        ))}
        <View style={{ marginTop: t.space.sm }}>{addButton}</View>
        <Text style={[t.type.bodySmall, { color: c.onSurfaceVariant, marginTop: t.space.sm }]}>
          Вимкнений касир не зможе увійти в застосунок. Його історія видач збережеться.
        </Text>
      </ScrollView>
    );
  }

  return (
    <SafeAreaView style={[styles.flex, { backgroundColor: c.screen }]}>
      <TopBar title="Персонал" onBack={onBack} />
      {body}
      {toast ? (
        <View pointerEvents="box-none" style={[styles.footer, { paddingHorizontal: t.space.lg, bottom: t.space.xl }]}>
          <Toast text={toast} />
        </View>
      ) : null}
      <Portal>
        <Dialog visible={Boolean(confirm)} onDismiss={() => setConfirm(null)} style={{ backgroundColor: c.surface, borderRadius: t.radius.xl }}>
          <Dialog.Title style={[t.type.headlineSmall, { color: c.onSurface }]}>Вимкнути касира?</Dialog.Title>
          <Dialog.Content>
            <Text style={[t.type.bodyMedium, { color: c.onSurfaceVariant }]}>
              {confirm ? `${confirm.display_name} не зможе увійти в застосунок, доки ви знову не ввімкнете обліковий запис. Історія видач збережеться.` : ''}
            </Text>
          </Dialog.Content>
          <Dialog.Actions>
            <Button onPress={() => setConfirm(null)} accessibilityLabel="Скасувати" labelStyle={t.type.labelLarge}>Скасувати</Button>
            <Button onPress={() => confirm && setActive(confirm, false)} accessibilityLabel="Вимкнути" labelStyle={t.type.labelLarge}>Вимкнути</Button>
          </Dialog.Actions>
        </Dialog>
      </Portal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  center: { alignItems: 'center', justifyContent: 'center' },
  footer: { position: 'absolute', left: 0, right: 0 },
});
