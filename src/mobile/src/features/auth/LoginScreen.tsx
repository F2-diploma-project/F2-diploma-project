import { useState } from 'react';
import { Image, KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import { TextInput } from 'react-native-paper';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Icon } from '../../components/icons/Icon';
import { AppButton, Banner, TextField } from '../../components/ui';
import { AuthError, LOGIN_PATTERN, PASSWORD_MIN, type AuthService, type StaffSession } from '../../data/auth';
import { formatTime } from '../../data/format';
import { radius, size, space, useTheme } from '../../theme';

const COLLAGE = [
  { src: require('../../../assets/photos/croissant_b.jpg'), style: { left: 0, top: 26, width: 76, height: 76, transform: [{ rotate: '-8deg' }] } },
  { src: require('../../../assets/photos/coffee.jpg'), style: { left: 144, top: 26, width: 76, height: 76, transform: [{ rotate: '8deg' }] } },
  { src: require('../../../assets/photos/quiche_a.jpg'), style: { left: 56, top: 4, width: 108, height: 108 } },
] as const;

type Message = { kind: 'error' | 'info'; text: string } | null;

const errorText = (e: unknown): string => {
  if (e instanceof AuthError) {
    if (e.code === 'INVALID_CREDENTIALS') return 'Неправильний логін або пароль. Перевірте їх і спробуйте ще раз.';
    if (e.code === 'ACCOUNT_LOCKED') return `Забагато спроб. Спробуйте після ${e.lockedUntil ? formatTime(e.lockedUntil) : 'кількох хвилин'}.`;
    if (e.code === 'TOO_MANY_REQUESTS') return 'Забагато спроб. Зачекайте хвилину й спробуйте ще раз.';
  }
  return 'Немає звʼязку. Перевірте звʼязок і спробуйте ще раз.';
};

export function LoginScreen({ service, onSignedIn }: { service: AuthService; onSignedIn: (session: StaffSession) => void }) {
  const t = useTheme();
  const c = t.colors;
  const [login, setLogin] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<Message>(null);

  const loginError = !touched ? null : !login.trim() ? 'Вкажіть логін' : !LOGIN_PATTERN.test(login.trim()) ? 'Лише латинські літери, цифри, крапка, дефіс або підкреслення' : null;
  const passwordError = !touched ? null : !password ? 'Вкажіть пароль' : password.length < PASSWORD_MIN ? `Щонайменше ${PASSWORD_MIN} символів` : null;

  const submit = async () => {
    setTouched(true);
    setMessage(null);
    if (!LOGIN_PATTERN.test(login.trim()) || password.length < PASSWORD_MIN) return;
    setBusy(true);
    try {
      onSignedIn(await service.login(login.trim(), password));
    } catch (e) {
      setMessage({ kind: 'error', text: errorText(e) });
    } finally {
      setBusy(false);
    }
  };


  return (
    <SafeAreaView style={[styles.flex, { backgroundColor: c.screen }]}>
      <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
          <View style={[styles.top, { gap: t.space.lg, paddingHorizontal: t.space.xl }]}>
            <View style={styles.collage} aria-hidden>
              {COLLAGE.map((p, i) => (
                <Image key={i} source={p.src} style={[styles.photo, p.style, { borderColor: c.card }]} />
              ))}
            </View>
            <View style={[styles.tag, { backgroundColor: c.card, borderRadius: t.radius.full, gap: t.size.tagGap }]}>
              <Icon name="bolt" color={c.primary} size={t.size.iconSm} />
              <Text style={[t.type.labelLarge, { color: c.onSurface }]}>Snap & Sell для закладів</Text>
            </View>
            <Text accessibilityRole="header" style={[t.type.headlineMedium, styles.center, { color: c.onSurface }]}>Вхід для персоналу</Text>
            <Text style={[t.type.bodyLarge, styles.center, { color: c.onSurfaceVariant }]}>Публікуйте залишки зміни й видавайте замовлення покупцям.</Text>
          </View>

          <View style={{ paddingHorizontal: t.space.lg, paddingBottom: t.space.xl, gap: t.space.md }}>
            <View style={[styles.card, { backgroundColor: c.card, borderRadius: t.radius.card, padding: t.space.md, gap: t.space.sm }]}>
              {message ? <Banner kind={message.kind} icon={message.kind === 'error' ? 'error' : 'person'} text={message.text} /> : null}
              <View>
                <TextField
                  label="Логін"
                  value={login}
                  onChangeText={setLogin}
                  autoCapitalize="none"
                  autoCorrect={false}
                  autoComplete="username"
                  textContentType="username"
                  returnKeyType="next"
                  error={loginError}
                />
              </View>
              <View>
                <TextField
                  label="Пароль"
                  value={password}
                  onChangeText={setPassword}
                  secureTextEntry={!showPassword}
                  autoCapitalize="none"
                  autoCorrect={false}
                  autoComplete="password"
                  textContentType="password"
                  returnKeyType="go"
                  onSubmitEditing={submit}
                  error={passwordError}
                  right={
                    <TextInput.Icon
                      accessibilityLabel={showPassword ? 'Сховати пароль' : 'Показати пароль'}
                      onPress={() => setShowPassword((v) => !v)}
                      icon={({ color }) => <Icon name={showPassword ? 'visibility_off' : 'visibility'} color={color} />}
                    />
                  }
                />
              </View>
              <View style={styles.forgot}>
                <AppButton variant="text" size="medium" label="Забули пароль?" onPress={() => setMessage({ kind: 'info', text: 'Пароль змінює адміністратор закладу. Зверніться до нього — він задасть новий.' })} />
              </View>
              <AppButton label="Увійти" onPress={submit} loading={busy} disabled={busy} />
            </View>
            <Text style={[t.type.bodySmall, styles.center, { color: c.onSurfaceVariant }]}>Роль визначиться автоматично.</Text>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  scroll: { flexGrow: 1, justifyContent: 'space-between' },
  top: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingTop: space['2xl'] + space.lg, paddingBottom: space.lg },
  collage: { width: 220, height: 120 },
  photo: { position: 'absolute', borderRadius: radius.photo, borderWidth: 4 },
  tag: { flexDirection: 'row', alignItems: 'center', paddingVertical: size.tagPadY, paddingLeft: size.tagPadLeft, paddingRight: size.tagPadRight },
  center: { textAlign: 'center' },
  card: {},
  forgot: { alignItems: 'flex-end' },
});
