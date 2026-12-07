import { useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, View } from 'react-native';
import { Button, TextInput } from 'react-native-paper';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Icon } from '../../components/icons/Icon';
import { Banner, FieldHint, TopBar } from '../../components/ui';
import { PASSWORD_MIN, StaffError, validateCashier, type CreateCashierRequest, type Staff, type StaffService } from '../../data/staff';
import { useTheme } from '../../theme';

/** «Новий касир» (Figma «17–18»): ім'я, логін і тимчасовий пароль (`POST /v1/venue/staff`). */
export function NewCashierScreen({ service, onClose, onCreated }: { service: StaffService; onClose: () => void; onCreated: (staff: Staff) => void }) {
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
  const show = (k: keyof CreateCashierRequest) => (k === 'login' && loginTaken ? 'Цей логін уже зайнятий' : touched ? errors[k] : null);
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
      else setProblem('Не вдалося створити обліковий запис. Перевірте звʼязок і спробуйте ще раз.');
    } finally {
      setBusy(false);
    }
  };

  const errorIcon = <TextInput.Icon icon={() => <Icon name="error" color={c.error} size={24} />} accessibilityLabel="Помилка" />;
  const field = (label: string, key: keyof CreateCashierRequest) => ({
    mode: 'outlined' as const,
    label,
    accessibilityLabel: label,
    theme: { roundness: t.radius.md },
    style: { backgroundColor: c.surface },
    error: Boolean(show(key)),
  });
  // Правило форм (рішення Марії, 2026-12-07): проміжок між полями завжди однаковий (space.sm, як на вході);
  // підказка лише тоді, коли є текст, — порожнього місця під полем не лишаємо.
  const helper = (key: keyof CreateCashierRequest, hint?: string) => {
    const err = show(key);
    if (err) return <FieldHint testID={`hint-${key}`} type="error">{err}</FieldHint>;
    return hint ? <FieldHint testID={`hint-${key}`} type="info">{hint}</FieldHint> : null;
  };

  return (
    <SafeAreaView style={[styles.flex, { backgroundColor: c.surface }]}>
      <TopBar title="Новий касир" onClose={onClose} />
      <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={{ paddingHorizontal: t.space.lg, paddingBottom: t.space.lg, gap: t.space.lg }} keyboardShouldPersistTaps="handled">
          <Banner kind="info" icon="info" text="Касир увійде з цим логіном і паролем. Передайте їх особисто: пароль потім не буде видно." />
          {problem ? <Banner kind="error" icon="error" text={problem} /> : null}
          <View testID="cashier-fields" style={{ gap: t.space.sm }}>
            <View>
              <TextInput {...field("Ім'я", 'display_name')} value={form.display_name} onChangeText={(display_name) => set({ display_name })} autoCapitalize="words" autoComplete="off" textContentType="none" right={show('display_name') ? errorIcon : undefined} />
              {helper('display_name')}
            </View>
            <View>
              <TextInput {...field('Логін', 'login')} value={form.login} onChangeText={(login) => set({ login })} autoCapitalize="none" autoCorrect={false} autoComplete="off" textContentType="none" right={show('login') ? errorIcon : undefined} />
              {helper('login', 'Латиниця, цифри, крапка, дефіс або _')}
            </View>
            <View>
              <TextInput
                {...field('Тимчасовий пароль', 'password')}
                value={form.password}
                onChangeText={(password) => set({ password })}
                secureTextEntry={!visible}
                autoCapitalize="none"
                autoCorrect={false}
                autoComplete="off"
                textContentType="none"
                right={
                  <TextInput.Icon
                    icon={() => <Icon name={visible ? 'visibility_off' : 'visibility'} color={c.onSurfaceVariant} size={24} />}
                    onPress={() => setVisible((v) => !v)}
                    accessibilityLabel={visible ? 'Сховати пароль' : 'Показати пароль'}
                    accessibilityRole="button"
                  />
                }
              />
              {helper('password', `Щонайменше ${PASSWORD_MIN} символів`)}
            </View>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
      <View style={{ padding: t.space.lg }}>
        <Button mode="contained" onPress={submit} loading={busy} disabled={busy} accessibilityLabel="Створити обліковий запис" style={{ borderRadius: t.radius.full }} contentStyle={{ height: t.size.buttonHeight }} labelStyle={t.type.labelLarge}>
          Створити обліковий запис
        </Button>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
});
