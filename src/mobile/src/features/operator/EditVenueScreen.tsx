import { useEffect, useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Platform, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { AppButton, BottomActions, Banner, TopBar } from '../../components/ui';
import { PlatformError, validatePlace, type PlatformService, type PlatformVenueDetail, type VenueChanges } from '../../data/platform';
import { useTheme } from '../../theme';
import { PhotoRow, PlaceFields, pickPhoto, type PlaceDraft } from './PlaceFields';
import { useVenuePhoto } from './VenueParts';

const draftOf = (v: PlatformVenueDetail): PlaceDraft => ({ name: v.name, address: v.address, latitude: v.latitude, longitude: v.longitude, timezone: v.timezone });

/** Лише змінені поля — щоб назва, адреса чи точка без змін не будили стрічку покупців. */
function changesOf(before: PlatformVenueDetail, after: PlaceDraft): VenueChanges {
  const changes: VenueChanges = {};
  if (after.name.trim() !== before.name) changes.name = after.name.trim();
  if (after.address.trim() !== before.address) changes.address = after.address.trim();
  if (after.latitude !== before.latitude) changes.latitude = after.latitude!;
  if (after.longitude !== before.longitude) changes.longitude = after.longitude!;
  if (after.timezone !== before.timezone) changes.timezone = after.timezone;
  return changes;
}

/**
 * «Змінити заклад» (Figma «11 Змінити заклад», рішення Марії 2026-12-18): фото, назва, точка на мапі, адреса й
 * часовий пояс (випадний список). Зберігається з версією: якщо заклад тим часом змінили — пояснення й свіжі дані.
 */
export function EditVenueScreen({ service, venueId, onClose, onSaved }: { service: PlatformService; venueId: string; onClose: () => void; onSaved: () => void }) {
  const t = useTheme();
  const c = t.colors;
  const [venue, setVenue] = useState<PlatformVenueDetail | null>(null);
  const [draft, setDraft] = useState<PlaceDraft | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const photo = useVenuePhoto(service, venue);

  useEffect(() => {
    let alive = true;
    service.getVenue(venueId).then(
      (v) => {
        if (!alive) return;
        setVenue(v);
        setDraft(draftOf(v));
      },
      () => alive && setProblem('Не вдалося завантажити заклад. Перевірте звʼязок і спробуйте ще раз.'),
    );
    return () => {
      alive = false;
    };
  }, [service, venueId]);

  const errors = draft ? validatePlace(draft) : null;

  const save = async () => {
    if (!venue || !draft || !errors || Object.values(errors).some(Boolean)) return;
    const changes = changesOf(venue, draft);
    if (Object.keys(changes).length === 0) return onSaved();
    setBusy(true);
    setProblem(null);
    try {
      await service.updateVenue(venue.id, venue.version, changes);
      onSaved();
    } catch (e) {
      if (e instanceof PlatformError && e.code === 'VERSION_CONFLICT') {
        // Свіжа версія з сервера; зміни людини лишаються в полях, щоб їх перевірити й зберегти ще раз.
        const fresh = await service.getVenue(venue.id).catch(() => null);
        if (fresh) setVenue(fresh);
        setProblem('Заклад щойно змінили. Перевірте дані й збережіть ще раз.');
      } else {
        setProblem('Не вдалося зберегти. Перевірте звʼязок і спробуйте ще раз.');
      }
    } finally {
      setBusy(false);
    }
  };

  const changePhoto = async () => {
    if (!venue) return;
    const picked = await pickPhoto();
    if (!picked) return;
    setProblem(null);
    try {
      setVenue(await service.setVenuePhoto(venue.id, picked));
    } catch (e) {
      setProblem(e instanceof PlatformError && (e.code === 'INVALID_IMAGE' || e.code === 'IMAGE_TOO_LARGE') ? 'Це фото не підходить. Оберіть JPEG чи PNG до 10 МБ.' : 'Не вдалося зберегти фото. Перевірте звʼязок і спробуйте ще раз.');
    }
  };

  return (
    <SafeAreaView style={[styles.flex, { backgroundColor: c.surface }]}>
      <TopBar title="Змінити заклад" onClose={onClose} />
      {!draft || !venue ? (
        <View style={[styles.flex, styles.center, { padding: t.space.lg }]}>{problem ? <Banner kind="error" icon="error" text={problem} /> : <ActivityIndicator accessibilityLabel="Завантажуємо" color={c.primary} />}</View>
      ) : (
        <>
          <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
            <ScrollView contentContainerStyle={{ paddingHorizontal: t.space.lg, paddingBottom: t.space.lg, gap: t.space.lg }} keyboardShouldPersistTaps="handled">
              {problem ? <Banner kind="error" icon="error" text={problem} /> : null}
              <PhotoRow source={photo} hasPhoto={Boolean(venue.photo_url)} onPick={() => void changePhoto()} />
              <PlaceFields
                value={draft}
                onChange={(patch) => setDraft((d) => (d ? { ...d, ...patch } : d))}
                errors={errors}
                withTimezone
                hint="Торкніться мапи, щоб перенести точку. Покупці побачать зміни за кілька хвилин."
              />
            </ScrollView>
          </KeyboardAvoidingView>
          <BottomActions>
            <AppButton label="Зберегти" onPress={save} loading={busy} disabled={busy} />
          </BottomActions>
        </>
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  center: { alignItems: 'center', justifyContent: 'center' },
});
