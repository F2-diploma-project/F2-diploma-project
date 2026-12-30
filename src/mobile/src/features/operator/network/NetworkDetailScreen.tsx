import { useEffect, useState } from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { AppButton, Banner, ConfirmDialog, EmptyState, Tag, TopBar } from '../../../components/ui';
import type { NetworkDetail, NetworkOwner, NetworkVenue, OperatorNetworkService } from '../../../data/network';
import { useTheme } from '../../../theme';
import { SettingsDivider, SettingsRow } from '../../profile/SettingsRow';

type Load = { state: 'loading' } | { state: 'error' } | { state: 'ready'; network: NetworkDetail };

/** Картка мережі оператора (PRD 7, FR-NET-02…03): точки (додати, вивести) і власники (додати, відкрити). */
export function NetworkDetailScreen({
  service,
  networkId,
  onBack,
  onAddVenue,
  onAddOwner,
  onOpenOwner,
}: {
  service: OperatorNetworkService;
  networkId: string;
  onBack: () => void;
  onAddVenue: () => void;
  onAddOwner: () => void;
  onOpenOwner: (owner: NetworkOwner) => void;
}) {
  const t = useTheme();
  const c = t.colors;
  const [load, setLoad] = useState<Load>({ state: 'loading' });
  const [reloadKey, setReloadKey] = useState(0);
  const [leaving, setLeaving] = useState<NetworkVenue | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    service.get(networkId).then(
      (network) => alive && setLoad({ state: 'ready', network }),
      () => alive && setLoad({ state: 'error' }),
    );
    return () => {
      alive = false;
    };
  }, [service, networkId, reloadKey]);

  const remove = async (venue: NetworkVenue) => {
    setLeaving(null);
    setProblem(null);
    try {
      setLoad({ state: 'ready', network: await service.removeVenue(networkId, venue.id) });
    } catch {
      setProblem('Не вдалося вивести точку. Перевірте звʼязок і спробуйте ще раз.');
    }
  };

  const card = { backgroundColor: c.card, borderRadius: t.radius.card, paddingVertical: t.space.xs };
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
          title="Не вдалося завантажити мережу"
          text="Перевірте звʼязок і спробуйте ще раз."
          actionLabel="Спробувати ще раз"
          onAction={() => {
            setLoad({ state: 'loading' });
            setReloadKey((k) => k + 1);
          }}
        />
      </View>
    );
  } else {
    const { network } = load;
    body = (
      <ScrollView contentContainerStyle={{ paddingHorizontal: t.space.lg, paddingBottom: t.space.xl, gap: t.space.lg }}>
        {problem ? <Banner kind="error" icon="error" text={problem} /> : null}
        <View style={{ gap: t.space.md }}>
          <Text accessibilityRole="header" style={[t.type.titleSmall, { color: c.onSurface }]}>Точки</Text>
          {network.venues.length > 0 ? (
            <View style={card}>
              {network.venues.map((venue, i) => (
                <View key={venue.id}>
                  {i > 0 ? <SettingsDivider /> : null}
                  <SettingsRow icon="storefront" title={venue.name} subtitle={venue.address} onPress={() => setLeaving(venue)} />
                  {venue.status === 'suspended' ? (
                    <View style={[styles.start, { paddingLeft: t.space.lg * 4, paddingBottom: t.space.md }]}>
                      <Tag tone="neutral" icon="pause_circle" label="Призупинено" />
                    </View>
                  ) : null}
                </View>
              ))}
            </View>
          ) : null}
          <AppButton variant="outlined" icon="add" label="Додати точку" onPress={onAddVenue} />
        </View>
        <View style={{ gap: t.space.md }}>
          <Text accessibilityRole="header" style={[t.type.titleSmall, { color: c.onSurface }]}>Власники</Text>
          {network.owners.length > 0 ? (
            <View style={card}>
              {network.owners.map((owner, i) => (
                <View key={owner.id}>
                  {i > 0 ? <SettingsDivider /> : null}
                  <SettingsRow icon="person" title={owner.display_name} subtitle={owner.login} onPress={owner.is_active ? () => onOpenOwner(owner) : undefined} />
                  {!owner.is_active ? (
                    <View style={[styles.start, { paddingLeft: t.space.lg * 4, paddingBottom: t.space.md }]}>
                      <Tag tone="neutral" icon="person_off" label="Вимкнено" />
                    </View>
                  ) : null}
                </View>
              ))}
            </View>
          ) : null}
          <AppButton variant="outlined" icon="add" label="Додати власника" onPress={onAddOwner} />
        </View>
      </ScrollView>
    );
  }

  return (
    <SafeAreaView edges={['top']} style={[styles.flex, { backgroundColor: c.screen }]}>
      <TopBar title={load.state === 'ready' ? load.network.name : 'Мережа'} onBack={onBack} />
      {body}
      <ConfirmDialog
        visible={leaving !== null}
        title="Вивести точку з мережі?"
        text={leaving ? `${leaving.name}\nВласники мережі більше не бачитимуть цю точку. Дані точки залишаться.` : ''}
        emphasis={leaving?.name}
        icon="storefront"
        confirmLabel="Вивести з мережі"
        destructive
        onConfirm={() => leaving && void remove(leaving)}
        onCancel={() => setLeaving(null)}
        testID="leave-confirm"
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  center: { alignItems: 'center', justifyContent: 'center' },
  start: { alignItems: 'flex-start' },
});
