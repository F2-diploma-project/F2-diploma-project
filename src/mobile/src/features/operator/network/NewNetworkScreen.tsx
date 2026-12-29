import { useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { AppButton, Banner, TextField, TopBar } from '../../../components/ui';
import { NETWORK_NAME_MAX, type OperatorNetworkService } from '../../../data/network';
import { useTheme } from '../../../theme';

/** «Нова мережа» оператора (PRD 7, FR-NET-01): лише назва; точки й власників додають на картці мережі. */
export function NewNetworkScreen({ service, onClose, onCreated }: { service: OperatorNetworkService; onClose: () => void; onCreated: (id: string) => void }) {
  const t = useTheme();
  const c = t.colors;
  const [name, setName] = useState('');
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const error = name.trim().length === 0 ? 'Введіть назву мережі' : name.trim().length > NETWORK_NAME_MAX ? `Не довше ${NETWORK_NAME_MAX} символів` : null;

  const save = async () => {
    setTouched(true);
    setProblem(null);
    if (error) return;
    setBusy(true);
    try {
      onCreated((await service.create(name.trim())).id);
    } catch {
      setProblem('Не вдалося створити мережу. Перевірте звʼязок і спробуйте ще раз.');
      setBusy(false);
    }
  };

  return (
    <SafeAreaView style={[styles.flex, { backgroundColor: c.surface }]}>
      <TopBar title="Нова мережа" onClose={onClose} />
      <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={{ paddingHorizontal: t.space.lg, paddingBottom: t.space.lg, gap: t.space.lg }} keyboardShouldPersistTaps="handled">
          {problem ? <Banner kind="error" icon="error" text={problem} /> : null}
          <TextField label="Назва мережі" value={name} onChangeText={setName} error={touched ? error : null} background="surface" autoFocus />
        </ScrollView>
      </KeyboardAvoidingView>
      <View style={{ padding: t.space.lg }}>
        <AppButton label="Створити" onPress={save} loading={busy} disabled={busy} />
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({ flex: { flex: 1 } });
