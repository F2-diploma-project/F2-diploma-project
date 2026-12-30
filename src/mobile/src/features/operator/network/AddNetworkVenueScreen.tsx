import { useEffect, useState } from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Banner, EmptyState, TopBar } from '../../../components/ui';
import { NetworkError, type FreeVenue, type OperatorNetworkService } from '../../../data/network';
import { useTheme } from '../../../theme';
import { SettingsRow } from '../../profile/SettingsRow';

type Load = { state: 'loading' } | { state: 'error' } | { state: 'ready'; venues: FreeVenue[] };

/** «Додати точку»: заклади, що ще не в мережі; натиск — додати до цієї мережі (FR-NET-02). */
export function AddNetworkVenueScreen({ service, networkId, onClose, onAdded }: { service: OperatorNetworkService; networkId: string; onClose: () => void; onAdded: () => void }) {
  const t = useTheme();
  const c = t.colors;
  const [load, setLoad] = useState<Load>({ state: 'loading' });
  const [reloadKey, setReloadKey] = useState(0);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    service.freeVenues().then(
      (venues) => alive && setLoad({ state: 'ready', venues }),
      () => alive && setLoad({ state: 'error' }),
    );
    return () => {
      alive = false;
    };
  }, [service, reloadKey]);

  const add = async (venue: FreeVenue) => {
    if (busy) return;
    setBusy(true);
    setProblem(null);
    try {
      await service.addVenue(networkId, venue.id);
      onAdded();
    } catch (e) {
      setProblem(e instanceof NetworkError && e.code === 'VENUE_IN_OTHER_NETWORK' ? 'Цей заклад уже в іншій мережі.' : 'Не вдалося додати точку. Перевірте звʼязок і спробуйте ще раз.');
      setBusy(false);
      setReloadKey((k) => k + 1);
    }
  };

  let body: React.ReactNode;
  if (load.state === 'loading') {
    body = (
      <View style={[styles.flex, styles.center]}>
        <ActivityIndicator accessibilityLabel="Завантажуємо" color={c.primary} />
      </View>
    );
  } else if (load.state === 'error') {
    body = (
      <View style={[styles.flex, styles.center]}>
        <EmptyState
          icon="cloud_off"
          tone="error"
          title="Не вдалося завантажити заклади"
          text="Перевірте звʼязок і спробуйте ще раз."
          actionLabel="Спробувати ще раз"
          onAction={() => {
            setLoad({ state: 'loading' });
            setReloadKey((k) => k + 1);
          }}
        />
      </View>
    );
  } else if (load.venues.length === 0) {
    body = (
      <View style={[styles.flex, styles.center]}>
        <EmptyState icon="storefront" title="Усі заклади вже в мережах" text="Нові заклади зʼявляться тут після підключення." />
      </View>
    );
  } else {
    body = (
      <ScrollView contentContainerStyle={{ paddingHorizontal: t.space.lg, paddingBottom: t.space.xl, gap: t.space.sm }}>
        {problem ? <Banner kind="error" icon="error" text={problem} /> : null}
        {load.venues.map((venue) => (
          <View key={venue.id} testID="free-venue" style={{ backgroundColor: c.card, borderRadius: t.radius.card, paddingVertical: t.space.xs }}>
            <SettingsRow icon="storefront" title={venue.name} subtitle={venue.address} onPress={() => void add(venue)} />
          </View>
        ))}
        {busy ? <ActivityIndicator accessibilityLabel="Завантажуємо" color={c.primary} /> : null}
      </ScrollView>
    );
  }

  return (
    <SafeAreaView edges={['top']} style={[styles.flex, { backgroundColor: c.screen }]}>
      <TopBar title="Додати точку" onClose={onClose} />
      {body}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  center: { alignItems: 'center', justifyContent: 'center' },
});
