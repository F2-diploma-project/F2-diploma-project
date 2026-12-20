import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { AppButton, Banner, ConfirmDialog, EmptyState, TopBar } from '../../components/ui';
import { lotsLabel, timezoneLabel, type PlatformService, type PlatformVenueDetail } from '../../data/platform';
import { useTheme } from '../../theme';
import { SettingsDivider, SettingsRow } from '../profile/SettingsRow';
import { StaffCard } from '../staff/StaffCard';
import { VenuePhoto, VenueStatusLabel, useVenuePhoto } from './VenueParts';

type Load = { state: 'loading' } | { state: 'ready'; venue: PlatformVenueDetail } | { state: 'error' };

/**
 * Картка закладу оператора (Figma «04 Заклад», «05 … призупинити», «06 … призупинено»): фото, адреса, часовий пояс,
 * адміністратори зі «Скинути пароль»; унизу «Додати адміністратора» і «Призупинити заклад» / «Відновити заклад».
 */
export function VenueDetailScreen({ service, venueId, onBack, onEdit, onAddAdmin, onResetPassword }: {
  service: PlatformService;
  venueId: string;
  onBack: () => void;
  onEdit: () => void;
  onAddAdmin: () => void;
  onResetPassword: (adminId: string, adminName: string) => void;
}) {
  const t = useTheme();
  const c = t.colors;
  const [load, setLoad] = useState<Load>({ state: 'loading' });
  const [confirm, setConfirm] = useState<'suspend' | 'resume' | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const reload = useCallback(() => {
    let alive = true;
    service.getVenue(venueId).then(
      (venue) => alive && setLoad({ state: 'ready', venue }),
      () => alive && setLoad({ state: 'error' }),
    );
    return () => {
      alive = false;
    };
  }, [service, venueId]);
  useEffect(reload, [reload]);

  const venue = load.state === 'ready' ? load.venue : null;
  const photo = useVenuePhoto(service, venue);

  const setSuspended = async (suspended: boolean) => {
    setConfirm(null);
    setProblem(null);
    setBusy(true);
    try {
      setLoad({ state: 'ready', venue: await service.setSuspended(venueId, suspended) });
    } catch {
      setProblem(suspended ? 'Не вдалося призупинити заклад. Перевірте звʼязок і спробуйте ще раз.' : 'Не вдалося відновити заклад. Перевірте звʼязок і спробуйте ще раз.');
    } finally {
      setBusy(false);
    }
  };

  if (!venue) {
    return (
      <SafeAreaView style={[styles.flex, { backgroundColor: c.screen }]}>
        <TopBar title="Заклад" onBack={onBack} />
        <View style={[styles.flex, styles.center]}>
          {load.state === 'error' ? (
            <EmptyState icon="cloud_off" tone="error" title="Не вдалося завантажити заклад" text="Перевірте звʼязок і спробуйте ще раз." actionLabel="Спробувати ще раз" onAction={() => { setLoad({ state: 'loading' }); reload(); }} />
          ) : (
            <ActivityIndicator color={c.primary} />
          )}
        </View>
      </SafeAreaView>
    );
  }

  const suspended = venue.status === 'suspended';
  const card = { backgroundColor: c.card, borderRadius: t.radius.card };
  return (
    <SafeAreaView style={[styles.flex, { backgroundColor: c.screen }]}>
      <TopBar title={venue.name} onBack={onBack} action={{ icon: 'edit', label: 'Змінити заклад', onPress: onEdit }} />
      <ScrollView contentContainerStyle={{ paddingHorizontal: t.space.lg, paddingBottom: t.space.lg, gap: t.space.sm }}>
        {suspended ? <Banner kind="warn" icon="pause_circle" text="Заклад призупинено. Працівники не можуть увійти, лоти приховано від покупців." /> : null}
        {problem ? <Banner kind="error" icon="error" text={problem} /> : null}
        <View style={[card, { paddingVertical: t.space.xs, marginTop: suspended || problem ? t.space.sm : 0 }]}>
          <View style={[styles.row, { padding: t.space.lg, gap: t.space.md }]}>
            <VenuePhoto source={photo} size={t.size.thumbLg} suspended={suspended} />
            <View style={[styles.flex, { gap: 2 }]}>
              <Text style={[t.type.titleSmall, { color: c.onSurface }]}>{venue.name}</Text>
              <Text style={[t.type.bodySmall, { color: c.onSurfaceVariant }]}>{suspended ? 'Лоти приховано від покупців' : lotsLabel(venue.active_lot_count)}</Text>
              <View style={{ marginTop: t.space.xs }}>
                <VenueStatusLabel status={venue.status} />
              </View>
            </View>
          </View>
          <SettingsDivider />
          <SettingsRow icon="location_on" title={venue.address} subtitle={`${venue.latitude.toFixed(4)}, ${venue.longitude.toFixed(4)}`} />
          <SettingsDivider />
          <SettingsRow icon="schedule" title="Часовий пояс" subtitle={timezoneLabel(venue.timezone)} />
        </View>
        <Text accessibilityRole="header" style={[t.type.titleMedium, { color: c.onSurface, marginTop: t.space.lg, marginBottom: t.space.xs }]}>Адміністратори</Text>
        {venue.admins.map((a) => (
          <StaffCard
            key={a.id}
            staff={a}
            trailing={
              <AppButton
                variant="text"
                size="medium"
                color={c.error}
                label="Скинути пароль"
                accessibilityLabel={`Скинути пароль: ${a.display_name}`}
                onPress={() => onResetPassword(a.id, a.display_name)}
              />
            }
          />
        ))}
      </ScrollView>
      <View style={{ paddingHorizontal: t.space.lg, paddingTop: t.space.lg, paddingBottom: t.space.xl, gap: t.space.sm }}>
        <AppButton variant="outlined" icon="add" label="Додати адміністратора" onPress={onAddAdmin} />
        {suspended ? (
          <AppButton label="Відновити заклад" onPress={() => setConfirm('resume')} loading={busy} disabled={busy} />
        ) : (
          <AppButton variant="outlined" color={c.error} icon="pause_circle" label="Призупинити заклад" onPress={() => setConfirm('suspend')} loading={busy} disabled={busy} />
        )}
      </View>
      <ConfirmDialog
        visible={confirm === 'suspend'}
        icon="pause_circle"
        destructive
        title="Призупинити заклад?"
        text={`${venue.name} зникне в покупців, працівники не зможуть увійти. Оплачені замовлення не видаватимуться до відновлення.`}
        emphasis={venue.name}
        confirmLabel="Призупинити"
        onConfirm={() => setSuspended(true)}
        onCancel={() => setConfirm(null)}
      />
      <ConfirmDialog
        visible={confirm === 'resume'}
        icon="check_circle"
        title="Відновити заклад?"
        text={`${venue.name} знову зʼявиться в покупців, працівники зможуть увійти.`}
        emphasis={venue.name}
        confirmLabel="Відновити"
        onConfirm={() => setSuspended(false)}
        onCancel={() => setConfirm(null)}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  row: { flexDirection: 'row', alignItems: 'center' },
  center: { alignItems: 'center', justifyContent: 'center' },
});
