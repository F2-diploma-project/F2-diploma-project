import { useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import { TextInput } from 'react-native-paper';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Icon } from '../../components/icons/Icon';
import { AppButton, BottomActions, Banner, TextField, TopBar } from '../../components/ui';
import { DEFAULT_TIMEZONE, PlatformError, validateAdmin, validatePlace, type PlatformService } from '../../data/platform';
import { PASSWORD_MIN, type CreateCashierRequest } from '../../data/staff';
import { useTheme } from '../../theme';
import { PhotoRow, PlaceFields, pickPhoto, type PickedPhoto, type PlaceDraft } from './PlaceFields';

/**
 * «Новий заклад» — майстер із двох кроків (рішення Марії, 2026-12-18): «Крок 1 з 2 · Заклад» (фото за бажанням,
 * назва, точка на мапі, адреса) → «Далі» → «Крок 2 з 2 · Перший адміністратор» → «Створити заклад».
 * Часового поясу у формі немає: Europe/Kyiv або пояс точки на мапі.
 */
export function NewVenueScreen({ service, onClose, onCreated }: { service: PlatformService; onClose: () => void; onCreated: (venueId: string, notice?: { photoFailed: true }) => void }) {
  const t = useTheme();
  const c = t.colors;
  const [step, setStep] = useState<1 | 2>(1);
  const [place, setPlace] = useState<PlaceDraft>({ name: '', address: '', latitude: null, longitude: null, timezone: DEFAULT_TIMEZONE });
  const [photo, setPhoto] = useState<PickedPhoto | null>(null);
  const [admin, setAdmin] = useState<CreateCashierRequest>({ display_name: '', login: '', password: '' });
  const [touched, setTouched] = useState<{ 1: boolean; 2: boolean }>({ 1: false, 2: false });
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [taken, setTaken] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  const placeErrors = validatePlace(place);
  const adminErrors = validateAdmin(admin);
  const loginTaken = taken !== null && taken.toLowerCase() === admin.login.trim().toLowerCase();
  const adminError = (k: keyof CreateCashierRequest) => (k === 'login' && loginTaken ? 'Цей логін уже зайнятий. Вигадайте інший.' : touched[2] ? adminErrors[k] : null);

  const next = () => {
    setTouched((s) => ({ ...s, 1: true }));
    if (Object.values(placeErrors).some(Boolean)) return;
    setStep(2);
  };

  const create = async () => {
    setTouched((s) => ({ ...s, 2: true }));
    setProblem(null);
    if (Object.values(adminErrors).some(Boolean) || loginTaken) return;
    setBusy(true);
    try {
      const venue = await service.createVenue({
        name: place.name.trim(),
        address: place.address.trim(),
        latitude: place.latitude!,
        longitude: place.longitude!,
        timezone: place.timezone,
        admin: { display_name: admin.display_name.trim(), login: admin.login.trim(), password: admin.password },
      });
      // Фото — окремим запитом; якщо не вдалося, заклад уже є: картка закладу скаже, що фото треба додати знову.
      const photoSaved = photo ? await service.setVenuePhoto(venue.id, photo).then(() => true, () => false) : true;
      if (photoSaved) onCreated(venue.id);
      else onCreated(venue.id, { photoFailed: true });
    } catch (e) {
      if (e instanceof PlatformError && e.code === 'LOGIN_TAKEN') setTaken(admin.login.trim());
      else setProblem('Не вдалося створити заклад. Перевірте звʼязок і спробуйте ще раз.');
    } finally {
      setBusy(false);
    }
  };

  const stepLine = (text: string) => <Text style={[t.type.titleSmall, { color: c.onSurface }]}>{text}</Text>;

  return (
    <SafeAreaView style={[styles.flex, { backgroundColor: c.surface }]}>
      <TopBar title="Новий заклад" onBack={step === 2 ? () => setStep(1) : undefined} onClose={onClose} />
      <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={{ paddingHorizontal: t.space.lg, paddingBottom: t.space.lg, gap: t.space.xl }} keyboardShouldPersistTaps="handled">
          {step === 1 ? (
            <>
              {stepLine('Крок 1 з 2 · Заклад')}
              <PhotoRow source={photo ? { uri: photo.uri } : null} hasPhoto={Boolean(photo)} onPick={() => void pickPhoto().then((p) => p && setPhoto(p))} />
              <PlaceFields
                value={place}
                onChange={(patch) => setPlace((p) => ({ ...p, ...patch }))}
                errors={touched[1] ? placeErrors : null}
                hint="Торкніться мапи, щоб позначити заклад. Тут його бачитимуть покупці."
              />
            </>
          ) : (
            <>
              {stepLine('Крок 2 з 2 · Перший адміністратор')}
              <Banner kind="info" icon="info" text="Пароль видно лише зараз. Передайте логін і пароль адміністратору особисто." />
              {problem ? <Banner kind="error" icon="error" text={problem} /> : null}
              <View style={{ gap: t.space.sm }}>
                <TextField label="Імʼя" background="surface" value={admin.display_name} error={adminError('display_name')} onChangeText={(display_name) => setAdmin((a) => ({ ...a, display_name }))} autoCapitalize="words" autoComplete="off" textContentType="none" />
                <TextField label="Логін" background="surface" value={admin.login} error={adminError('login')} hint="Латинські літери, цифри, крапка, дефіс або підкреслення" onChangeText={(login) => setAdmin((a) => ({ ...a, login }))} autoCapitalize="none" autoCorrect={false} autoComplete="off" textContentType="none" />
                <TextField
                  label="Тимчасовий пароль"
                  background="surface"
                  value={admin.password}
                  error={adminError('password')}
                  hint={`Щонайменше ${PASSWORD_MIN} символів`}
                  onChangeText={(password) => setAdmin((a) => ({ ...a, password }))}
                  secureTextEntry={!visible}
                  autoCapitalize="none"
                  autoCorrect={false}
                  autoComplete="off"
                  textContentType="none"
                  right={
                    <TextInput.Icon
                      icon={() => <Icon name={visible ? 'visibility_off' : 'visibility'} color={c.onSurfaceVariant} />}
                      onPress={() => setVisible((v) => !v)}
                      accessibilityLabel={visible ? 'Сховати пароль' : 'Показати пароль'}
                      accessibilityRole="button"
                    />
                  }
                />
              </View>
            </>
          )}
        </ScrollView>
      </KeyboardAvoidingView>
      <BottomActions>
        {step === 1 ? <AppButton label="Далі" onPress={next} /> : <AppButton label="Створити заклад" onPress={create} loading={busy} disabled={busy} />}
      </BottomActions>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
});
