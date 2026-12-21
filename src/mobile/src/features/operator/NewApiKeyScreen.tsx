import * as Clipboard from 'expo-clipboard';
import { useEffect, useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { AppButton, Banner, TextField, Toast, TopBar } from '../../components/ui';
import { PlatformError, validateKeyName, type CreatedApiKey, type PlatformService } from '../../data/platform';
import { useTheme } from '../../theme';

const CLIPBOARD_TTL_MS = 60_000;

/**
 * «Новий ключ» → «Ключ створено» (Figma «09», «10»): ключ показується лише тут і один раз; «Скопіювати ключ» кладе його
 * в буфер обміну. Після «Завершити» ключа ніде не видно.
 */
export function NewApiKeyScreen({ service, onClose, onDone }: { service: PlatformService; onClose: () => void; onDone: () => void }) {
  const t = useTheme();
  const c = t.colors;
  const [name, setName] = useState('');
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [created, setCreated] = useState<CreatedApiKey | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const error = touched ? validateKeyName(name) : null;

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 4000);
    return () => clearTimeout(timer);
  }, [toast]);

  const create = async () => {
    setTouched(true);
    setProblem(null);
    if (validateKeyName(name)) return;
    setBusy(true);
    try {
      setCreated(await service.createApiKey(name.trim()));
    } catch (e) {
      setProblem(
        e instanceof PlatformError && e.code === 'API_KEY_LIMIT_REACHED'
          ? 'Уже діють два ключі. Відкличте один, щоб створити новий.'
          : 'Не вдалося створити ключ. Перевірте звʼязок і спробуйте ще раз.',
      );
    } finally {
      setBusy(false);
    }
  };

  const [copied, setCopied] = useState<string | null>(null);
  // Ключ у буфері обміну бачать інші застосунки: за хвилину прибираємо його, якщо там досі він.
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => {
      void Clipboard.getStringAsync()
        .then((now) => (now === copied ? Clipboard.setStringAsync('') : undefined))
        .catch(() => undefined);
    }, CLIPBOARD_TTL_MS);
    return () => clearTimeout(timer);
  }, [copied]);

  const copy = async () => {
    if (!created) return;
    await Clipboard.setStringAsync(created.key);
    setCopied(created.key);
    setToast('Ключ скопійовано');
  };

  if (created) {
    return (
      <SafeAreaView style={[styles.flex, { backgroundColor: c.surface }]}>
        <TopBar title="Ключ створено" onClose={onDone} />
        <ScrollView contentContainerStyle={{ paddingHorizontal: t.space.lg, gap: t.space.lg }}>
          <Banner kind="ok" icon="check_circle" text="Скопіюйте ключ зараз і передайте розробникам застосунку покупців. Більше його не буде видно." />
          <TextField label={`Ключ · ${created.name}`} background="surface" value={created.key} editable={false} selectTextOnFocus autoCorrect={false} multiline />
        </ScrollView>
        {toast ? (
          <View pointerEvents="none" style={{ paddingHorizontal: t.space.lg }}>
            <Toast text={toast} icon="content_copy" />
          </View>
        ) : null}
        <View style={{ padding: t.space.lg, gap: t.space.sm }}>
          <AppButton variant="outlined" icon="content_copy" label="Скопіювати ключ" onPress={copy} />
          <AppButton label="Завершити" onPress={onDone} />
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={[styles.flex, { backgroundColor: c.surface }]}>
      <TopBar title="Новий ключ" onClose={onClose} />
      <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={{ paddingHorizontal: t.space.lg, gap: t.space.lg }} keyboardShouldPersistTaps="handled">
          <Banner kind="info" icon="info" text="Назвіть ключ так, щоб було зрозуміло, хто ним користується." />
          {problem ? <Banner kind="error" icon="error" text={problem} /> : null}
          <TextField label="Назва" background="surface" value={name} error={error} onChangeText={setName} autoCapitalize="sentences" />
        </ScrollView>
      </KeyboardAvoidingView>
      <View style={{ padding: t.space.lg }}>
        <AppButton label="Створити ключ" onPress={create} loading={busy} disabled={busy} />
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
});
