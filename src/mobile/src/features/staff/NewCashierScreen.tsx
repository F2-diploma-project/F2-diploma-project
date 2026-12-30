import { useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, View } from 'react-native';
import { TextInput } from 'react-native-paper';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Icon } from '../../components/icons/Icon';
import { AppButton, BottomActions, Banner, TextField, TopBar } from '../../components/ui';
import { FORBIDDEN_TEXT, generatePassword, PASSWORD_MIN, StaffError, validateCashier, type CreateCashierRequest, type Staff, type StaffService } from '../../data/staff';
import { useTheme } from '../../theme';

/**
 * «Новий касир» (Figma «17–18»): імʼя, логін і тимчасовий пароль (`POST /v1/venue/staff`).
 * Та сама форма — «Новий адміністратор» оператора платформи (інші заголовок, пояснення й кнопка).
 */
export function NewCashierScreen<T = Staff>({
  service,
  onClose,
  onCreated,
  title = 'Новий касир',
  intro = 'Касир увійде з цим логіном і паролем. Передайте їх особисто: пароль потім не буде видно.',
  submitLabel = 'Додати касира',
}: {
  /** Касир, адміністратор чи власник мережі — той самий запит, своя відповідь. */
  service: { create: (input: Parameters<StaffService['create']>[0]) => Promise<T> };
  onClose: () => void;
  onCreated: (created: T) => void;
  title?: string;
  intro?: string;
  submitLabel?: string;
}) {
  const t = useTheme();
  const c = t.colors;
  const [form, setForm] = useState<CreateCashierRequest>({ display_name: '', login: '', password: '' });
  const [touched, setTouched] = useState(false);
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [taken, setTaken] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  const errors = validateCashier(form);
  const loginTaken = taken !== null && taken.toLowerCase() === form.login.trim().toLowerCase();
  const show = (k: keyof CreateCashierRequest) => (k === 'login' && loginTaken ? 'Цей логін уже зайнятий. Вигадайте інший.' : touched ? errors[k] : null);
  const set = (patch: Partial<CreateCashierRequest>) => setForm((f) => ({ ...f, ...patch }));

  const submit = async () => {
    setTouched(true);
    setProblem(null);
    if (Object.values(errors).some(Boolean) || loginTaken) return;
    setBusy(true);
    try {
      onCreated(await service.create({ display_name: form.display_name.trim(), login: form.login.trim(), password: form.password }));
    } catch (e) {
      if (e instanceof StaffError && e.code === 'LOGIN_TAKEN') setTaken(form.login.trim());
      else if (e instanceof StaffError && e.code === 'FORBIDDEN') setProblem(FORBIDDEN_TEXT);
      else setProblem('Не вдалося створити обліковий запис. Перевірте звʼязок і спробуйте ще раз.');
    } finally {
      setBusy(false);
    }
  };

  // Правило форм (рішення Марії, 2026-12-07): проміжок між полями завжди однаковий (space.sm, як на вході);
  // підказка лише тоді, коли є текст, — порожнього місця під полем не лишаємо.
  const field = (label: string, key: keyof CreateCashierRequest, hint?: string) => ({ label, background: 'surface' as const, error: show(key), hint, hintTestID: `hint-${key}` });

  return (
    <SafeAreaView style={[styles.flex, { backgroundColor: c.surface }]}>
      <TopBar title={title} onClose={onClose} />
      <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={{ paddingHorizontal: t.space.lg, paddingBottom: t.space.lg, gap: t.space.lg }} keyboardShouldPersistTaps="handled">
          <Banner kind="info" icon="info" text={intro} />
          {problem ? <Banner kind="error" icon="error" text={problem} /> : null}
          <View testID="cashier-fields" style={{ gap: t.space.sm }}>
            <TextField {...field("Імʼя", 'display_name')} value={form.display_name} onChangeText={(display_name) => set({ display_name })} autoCapitalize="words" autoComplete="off" textContentType="none" />
            <TextField {...field('Логін', 'login', 'Латинські літери, цифри, крапка, дефіс або підкреслення')} value={form.login} onChangeText={(login) => set({ login })} autoCapitalize="none" autoCorrect={false} autoComplete="off" textContentType="none" />
            <View>
              <TextField
                {...field('Тимчасовий пароль', 'password', `Щонайменше ${PASSWORD_MIN} символів`)}
                value={form.password}
                onChangeText={(password) => set({ password })}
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
              <View style={styles.generate}>
                <AppButton
                  variant="text"
                  size="medium"
                  icon="key"
                  label="Згенерувати пароль"
                  onPress={() => {
                    set({ password: generatePassword() });
                    setVisible(true);
                  }}
                />
              </View>
            </View>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
      <BottomActions>
        <AppButton label={submitLabel} onPress={submit} loading={busy} disabled={busy} />
      </BottomActions>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  generate: { alignItems: 'flex-start' },
});
