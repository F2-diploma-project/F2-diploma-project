import { useEffect, useState } from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Banner, EmptyState, SelectRow, TopBar } from '../../components/ui';
import type { NetworkService, NetworkVenue } from '../../data/network';
import { useTheme } from '../../theme';

type Load = { state: 'loading' } | { state: 'error' } | { state: 'ready'; venues: NetworkVenue[] };

/**
 * «Змінити точку» (PRD 7, FR-NET-05): «Усі точки» і кожна робоча точка мережі; поточна — з позначкою.
 * `currentId` null — зараз «Усі точки».
 */
export function SwitchVenueScreen({
  service,
  currentId,
  onSwitch,
  onClose,
}: {
  service: NetworkService;
  currentId: string | null;
  onSwitch: (venue: { id: string; name: string } | null) => Promise<void>;
  onClose: () => void;
}) {
  const t = useTheme();
  const c = t.colors;
  const [load, setLoad] = useState<Load>({ state: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let alive = true;
    service.network().then(
      (network) => alive && setLoad({ state: 'ready', venues: network.venues.filter((v) => v.status === 'active') }),
      () => alive && setLoad({ state: 'error' }),
    );
    return () => {
      alive = false;
    };
  }, [service, attempt]);

  const pick = async (venue: { id: string; name: string } | null) => {
    if (busy) return;
    if ((venue?.id ?? null) === currentId) {
      onClose();
      return;
    }
    setBusy(true);
    setFailed(false);
    try {
      await onSwitch(venue);
    } catch {
      setFailed(true);
      setBusy(false);
      setAttempt((n) => n + 1);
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
        <EmptyState icon="cloud_off" title="Немає звʼязку" text="Не вдалося завантажити точки. Перевірте звʼязок і спробуйте ще раз." actionLabel="Спробувати ще раз" onAction={() => {
            setLoad({ state: 'loading' });
            setAttempt((n) => n + 1);
          }} />
      </View>
    );
  } else {
    body = (
      <ScrollView contentContainerStyle={{ paddingHorizontal: t.space.lg, paddingBottom: t.space.xl, gap: t.space.sm }}>
        {failed ? <Banner kind="error" icon="error" text="Ця точка недоступна. Оновіть список і спробуйте ще раз." /> : null}
        <SelectRow title="Усі точки" accessibilityLabel="Усі точки, зведені цифри мережі" selected={currentId === null} onPress={() => void pick(null)} testID="switch-all" />
        {load.venues.map((venue) => (
          <SelectRow key={venue.id} title={venue.name} selected={currentId === venue.id} onPress={() => void pick(venue)} accessibilityLabel={`${venue.name}, ${venue.address}`} testID="switch-point" />
        ))}
        {busy ? <ActivityIndicator accessibilityLabel="Завантажуємо" color={c.primary} /> : null}
      </ScrollView>
    );
  }

  return (
    <SafeAreaView edges={['top']} style={[styles.flex, { backgroundColor: c.screen }]}>
      <TopBar title="Змінити точку" onClose={onClose} />
      {body}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingBottom: 160 },
});
