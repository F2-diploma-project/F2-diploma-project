import { useEffect, useState } from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { EmptyState, ScreenHeader, Tag } from '../../components/ui';
import { useBottomNavInset } from '../../components/ui/BottomNav';
import type { NetworkService, NetworkVenue } from '../../data/network';
import { useTheme } from '../../theme';
import { SettingsRow } from '../profile/SettingsRow';

type Load = { state: 'loading' } | { state: 'error' } | { state: 'ready'; venues: NetworkVenue[] };

/** «Точки» власника (PRD 7): усі точки мережі; натиск — працювати в точці як адміністратор. */
export function PointsScreen({ service, onOpen }: { service: NetworkService; onOpen: (venue: NetworkVenue) => void }) {
  const t = useTheme();
  const c = t.colors;
  const inset = useBottomNavInset();
  const [load, setLoad] = useState<Load>({ state: 'loading' });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let alive = true;
    service.network().then(
      (network) => alive && setLoad({ state: 'ready', venues: network.venues }),
      () => alive && setLoad({ state: 'error' }),
    );
    return () => {
      alive = false;
    };
  }, [service, attempt]);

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
  } else if (load.venues.length === 0) {
    body = (
      <View style={styles.center}>
        <EmptyState icon="storefront" title="У мережі ще немає точок" text="Оператор платформи додасть ваші заклади до мережі." />
      </View>
    );
  } else {
    body = (
      <ScrollView contentContainerStyle={{ paddingHorizontal: t.space.lg, paddingBottom: inset, gap: t.space.sm }}>
        {load.venues.map((venue) => (
          <View key={venue.id} testID="point-row" style={{ backgroundColor: c.card, borderRadius: t.radius.card, paddingVertical: t.space.xs }}>
            <SettingsRow icon="storefront" title={venue.name} subtitle={venue.address} onPress={venue.status === 'active' ? () => onOpen(venue) : undefined} />
            {venue.status === 'suspended' ? (
              <View style={[styles.start, { paddingLeft: t.space.lg * 4, paddingBottom: t.space.md }]}>
                <Tag tone="neutral" icon="pause_circle" label="Призупинено" />
              </View>
            ) : null}
          </View>
        ))}
      </ScrollView>
    );
  }

  return (
    <SafeAreaView edges={['top']} style={[styles.flex, { backgroundColor: c.screen }]}>
      <ScreenHeader title="Точки" />
      {body}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  start: { alignItems: 'flex-start' },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingBottom: 160 },
});
