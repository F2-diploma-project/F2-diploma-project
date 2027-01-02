import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { AppButton, Banner, ConfirmDialog, EmptyState, TopBar } from '../../components/ui';
import { lotsLine, PlatformError, timezoneLabel, type PlatformService, type PlatformVenueDetail } from '../../data/platform';
import type { Staff } from '../../data/staff';
import { useTheme } from '../../theme';
import { SettingsDivider, SettingsRow } from '../profile/SettingsRow';
import { StaffCard } from '../staff/StaffCard';
import { VenuePhoto, VenueStatusLabel, useVenuePhoto } from './VenueParts';

type Load = { state: 'loading' } | { state: 'ready'; venue: PlatformVenueDetail } | { state: 'error' };

/**
 * Картка закладу оператора (Figma «04 Заклад», «05 … призупинити», «06 … призупинено»): фото, адреса, часовий пояс,
 * адміністратори зі «Скинути пароль» і «Вимкнути» / «Увімкнути»; унизу «Додати адміністратора» і «Призупинити заклад» /
 * «Відновити заклад». Єдиного активного адміністратора вимкнути не можна (заклад лишився б без керування): дії немає.
 */
const LAST_ADMIN_TEXT = 'Це останній активний адміністратор закладу. Спершу додайте або увімкніть іншого.';
/** Заклад створено, а фото не завантажилося (текст погодила Марія, 2026-12-30). */
export const VENUE_PHOTO_FAILED_TEXT = 'Заклад створено, але фото не завантажилося. Додайте його ще раз через „Змінити заклад“.';

export function VenueDetailScreen({ service, venueId, photoFailed = false, onBack, onEdit, onAddAdmin, onResetPassword }: {
  service: PlatformService;
  venueId: string;
  /** Щойно створений заклад, фото якого не завантажилось. */
  photoFailed?: boolean;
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
  const [switchOff, setSwitchOff] = useState<Staff | null>(null);
  const [switching, setSwitching] = useState<string | null>(null);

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

  const setAdminActive = async (admin: Staff, active: boolean) => {
    setSwitchOff(null);
    setProblem(null);
    setSwitching(admin.id);
    try {
      const updated = await service.setAdminActive(venueId, admin.id, active);
      setLoad((current) =>
        current.state === 'ready' ? { state: 'ready', venue: { ...current.venue, admins: current.venue.admins.map((a) => (a.id === updated.id ? updated : a)) } } : current,
      );
    } catch (e) {
      if (e instanceof PlatformError && e.code === 'LAST_ACTIVE_ADMIN') setProblem(LAST_ADMIN_TEXT);
      else setProblem(active ? 'Не вдалося увімкнути адміністратора. Перевірте звʼязок і спробуйте ще раз.' : 'Не вдалося вимкнути адміністратора. Перевірте звʼязок і спробуйте ще раз.');
    } finally {
      setSwitching(null);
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
            <ActivityIndicator accessibilityLabel="Завантажуємо" color={c.primary} />
          )}
        </View>
      </SafeAreaView>
    );
  }

  const suspended = venue.status === 'suspended';
  const activeAdmins = venue.admins.filter((a) => a.is_active).length;
  const card = { backgroundColor: c.card, borderRadius: t.radius.card };
  return (
    <SafeAreaView style={[styles.flex, { backgroundColor: c.screen }]}>
      <TopBar title={venue.name} onBack={onBack} action={{ icon: 'edit', label: 'Змінити заклад', onPress: onEdit }} />
      <ScrollView contentContainerStyle={{ paddingHorizontal: t.space.lg, paddingBottom: t.space.lg, gap: t.space.sm }}>
        {suspended ? <Banner kind="warn" icon="pause_circle" text="Заклад призупинено. Працівники не можуть увійти, лоти приховано від покупців." /> : null}
        {photoFailed ? <Banner kind="warn" icon="photo_camera" text={VENUE_PHOTO_FAILED_TEXT} /> : null}
        {problem ? <Banner kind="error" icon="error" text={problem} /> : null}
        <View style={[card, { paddingVertical: t.space.xs, marginTop: suspended || problem ? t.space.sm : 0 }]}>
          <View style={[styles.row, { padding: t.space.md, gap: t.space.md }]}>
            <VenuePhoto source={photo} size={t.size.thumbLg} suspended={suspended} />
            <View style={[styles.flex, { gap: t.space.xs }]}>
              <Text style={[t.type.titleMedium, { color: c.onSurface }]}>{venue.name}</Text>
              <Text style={[t.type.bodyMedium, { color: c.onSurfaceVariant }]}>{suspended ? 'Лоти приховано від покупців' : lotsLine(venue.active_lot_count)}</Text>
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
        <Text accessibilityRole="header" style={[t.type.titleSmall, { color: c.onSurface, marginTop: t.space.lg, marginBottom: t.space.xs }]}>Адміністратори</Text>
        {venue.admins.map((a) => (
          <StaffCard
            key={a.id}
            staff={a}
            trailing={
              <View style={[styles.actions, { gap: t.space.xs }]}>
                {a.is_active ? (
                  <AppButton
                    variant="text"
                    size="medium"
                    color={c.error}
                    label="Скинути пароль"
                    accessibilityLabel={`Скинути пароль: ${a.display_name}`}
                    onPress={() => onResetPassword(a.id, a.display_name)}
                  />
                ) : null}
                {a.is_active && activeAdmins > 1 ? (
                  <AppButton
                    variant="text"
                    size="medium"
                    color={c.error}
                    label="Вимкнути"
                    accessibilityLabel={`Вимкнути: ${a.display_name}`}
                    onPress={() => setSwitchOff(a)}
                    loading={switching === a.id}
                    disabled={switching !== null}
                  />
                ) : null}
                {!a.is_active ? (
                  <AppButton
                    variant="text"
                    size="medium"
                    label="Увімкнути"
                    accessibilityLabel={`Увімкнути: ${a.display_name}`}
                    onPress={() => void setAdminActive(a, true)}
                    loading={switching === a.id}
                    disabled={switching !== null}
                  />
                ) : null}
              </View>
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
        visible={switchOff !== null}
        icon="person_off"
        destructive
        title="Вимкнути адміністратора?"
        text={switchOff ? `${switchOff.display_name} не зможе увійти в застосунок, відкриті сесії закриються одразу. Увімкнути знову можна тут.` : ''}
        emphasis={switchOff?.display_name}
        confirmLabel="Вимкнути"
        onConfirm={() => switchOff && void setAdminActive(switchOff, false)}
        onCancel={() => setSwitchOff(null)}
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
  actions: { alignItems: 'flex-end' },
});
