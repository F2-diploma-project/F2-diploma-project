import { useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, View } from 'react-native';
import { TextInput } from 'react-native-paper';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Icon } from '../../components/icons/Icon';
import { AppButton, BottomActions, Banner, TextField, TopBar } from '../../components/ui';
import type { PlatformService } from '../../data/platform';
import { PASSWORD_MAX, PASSWORD_MIN } from '../../data/staff';
import { useTheme } from '../../theme';

/**
 * «Новий пароль» адміністратора (Figma «08»): оператор вводить пароль двічі; адміністратор виходить з усіх пристроїв,
 * блокування входу знімається. Старий пароль ніде не показується.
 */
export function AdminPasswordScreen({ service, venueId, adminId, adminName, onClose, onDone }: {
  service: Pick<PlatformService, 'resetAdminPassword'>;
  /** Заклад адміністратора або мережа власника (та сама форма). */
  venueId: string;
  adminId: string;
  adminName: string;
  onClose: () => void;
  onDone: () => void;
}) {
  const t = useTheme();
  const c = t.colors;
  const [password, setPassword] = useState('');
  const [repeat, setRepeat] = useState('');
  const [touched, setTouched] = useState(false);
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const passwordError = password.length < PASSWORD_MIN ? `Щонайменше ${PASSWORD_MIN} символів · зараз ${password.length}` : password.length > PASSWORD_MAX ? `Не довше ${PASSWORD_MAX} символів` : null;
  const repeatError = repeat !== password ? 'Паролі не збігаються. Введіть той самий пароль ще раз.' : null;

  const save = async () => {
    setTouched(true);
    setProblem(null);
    if (passwordError || repeatError) return;
    setBusy(true);
    try {
      await service.resetAdminPassword(venueId, adminId, password);
      onDone();
    } catch {
      setProblem('Не вдалося змінити пароль. Перевірте звʼязок і спробуйте ще раз.');
    } finally {
      setBusy(false);
    }
  };

  const eye = (
    <TextInput.Icon
      icon={() => <Icon name={visible ? 'visibility_off' : 'visibility'} color={c.onSurfaceVariant} />}
      onPress={() => setVisible((v) => !v)}
      accessibilityLabel={visible ? 'Сховати пароль' : 'Показати пароль'}
      accessibilityRole="button"
    />
  );
  const secret = { secureTextEntry: !visible, autoCapitalize: 'none' as const, autoCorrect: false, autoComplete: 'off' as const, textContentType: 'none' as const, background: 'surface' as const, right: eye };

  return (
    <SafeAreaView style={[styles.flex, { backgroundColor: c.surface }]}>
      <TopBar title="Новий пароль" onClose={onClose} />
      <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={{ paddingHorizontal: t.space.lg, paddingBottom: t.space.lg, gap: t.space.lg }} keyboardShouldPersistTaps="handled">
          <Banner kind="info" icon="info" text={`${adminName} вийде з усіх пристроїв і зможе увійти лише з новим паролем. Передайте пароль особисто.`} />
          {problem ? <Banner kind="error" icon="error" text={problem} /> : null}
          <View style={{ gap: t.space.sm }}>
            <TextField label="Новий пароль" value={password} onChangeText={setPassword} error={touched ? passwordError : null} hint={`Щонайменше ${PASSWORD_MIN} символів`} {...secret} />
            <TextField label="Повторіть пароль" value={repeat} onChangeText={setRepeat} error={touched ? repeatError : null} {...secret} />
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
      <BottomActions>
        <AppButton label="Зберегти пароль" onPress={save} loading={busy} disabled={busy} />
      </BottomActions>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
});
