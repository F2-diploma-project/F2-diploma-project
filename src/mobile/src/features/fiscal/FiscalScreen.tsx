import { useEffect, useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { AppButton, Banner, ConfirmDialog, EmptyState, TextField, Toggle, TopBar } from '../../components/ui';
import { FiscalError, validFiscalConnect, type FiscalConnection, type FiscalErrorCode, type FiscalService } from '../../data/fiscal';
import { FORBIDDEN_TEXT } from '../../data/staff';
import { useTheme } from '../../theme';

const REJECTED_TEXT = 'Не вдалося підключитися до Checkbox. Перевірте ключ і PIN-код.';
const UNAVAILABLE_TEXT = 'Checkbox зараз недоступний. Спробуйте пізніше.';
const SAVE_FAILED_TEXT = 'Не вдалося зберегти. Перевірте звʼязок і спробуйте ще раз.';

type Load = { state: 'loading' } | { state: 'error'; code: FiscalErrorCode } | { state: 'ready'; conn: FiscalConnection };

const codeOf = (e: unknown): FiscalErrorCode => (e instanceof FiscalError ? e.code : 'NETWORK');

function connectErrorText(code: FiscalErrorCode): string {
  if (code === 'CREDENTIALS_REJECTED' || code === 'VALIDATION') return REJECTED_TEXT;
  if (code === 'FORBIDDEN') return FORBIDDEN_TEXT;
  if (code === 'NETWORK') return SAVE_FAILED_TEXT;
  return UNAVAILABLE_TEXT;
}

/**
 * «Фіскальні чеки» (PRD 6, UC-1–UC-3): підключення каси Checkbox ключем ліцензії й PIN-кодом касира, перемикач
 * «Видавати чеки» й відключення. Лише адміністратор. Ключ і PIN-код після підключення зникають з екрана.
 */
export function FiscalScreen({ service, onBack }: { service: FiscalService; onBack: () => void }) {
  const t = useTheme();
  const c = t.colors;
  const [load, setLoad] = useState<Load>({ state: 'loading' });
  const [reloadKey, setReloadKey] = useState(0);
  const [licenseKey, setLicenseKey] = useState('');
  const [pinCode, setPinCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmOff, setConfirmOff] = useState(false);

  useEffect(() => {
    let alive = true;
    service.get().then(
      (conn) => alive && setLoad({ state: 'ready', conn }),
      (e: unknown) => alive && setLoad({ state: 'error', code: codeOf(e) }),
    );
    return () => {
      alive = false;
    };
  }, [service, reloadKey]);

  if (load.state !== 'ready') {
    const forbidden = load.state === 'error' && load.code === 'FORBIDDEN';
    return (
      <SafeAreaView style={[styles.flex, { backgroundColor: c.surface }]}>
        <TopBar title="Фіскальні чеки" onBack={onBack} />
        <View style={[styles.flex, styles.center]}>
          {load.state === 'loading' ? (
            <ActivityIndicator accessibilityLabel="Завантажуємо" color={c.primary} size="large" />
          ) : (
            <EmptyState
              icon={forbidden ? 'error' : 'cloud_off'}
              title={forbidden ? 'Немає доступу' : 'Немає звʼязку'}
              text={forbidden ? FORBIDDEN_TEXT : 'Не вдалося відкрити фіскальні чеки. Перевірте звʼязок і спробуйте ще раз.'}
              actionLabel={forbidden ? undefined : 'Спробувати ще раз'}
              onAction={forbidden ? undefined : () => {
                setLoad({ state: 'loading' });
                setReloadKey((k) => k + 1);
              }}
            />
          )}
        </View>
      </SafeAreaView>
    );
  }

  const { conn } = load;
  const working = conn.connected && conn.status === 'connected';
  const input = { license_key: licenseKey, pin_code: pinCode };

  const connect = async () => {
    if (busy || !validFiscalConnect(input)) return;
    setBusy(true);
    setError(null);
    try {
      const next = await service.connect(input);
      setLicenseKey('');
      setPinCode('');
      setLoad({ state: 'ready', conn: next });
    } catch (e) {
      setError(connectErrorText(codeOf(e)));
    } finally {
      setBusy(false);
    }
  };

  const toggle = async (enabled: boolean) => {
    setError(null);
    setLoad({ state: 'ready', conn: { ...conn, enabled } });
    try {
      setLoad({ state: 'ready', conn: await service.setEnabled(enabled) });
    } catch {
      setLoad({ state: 'ready', conn });
      setError(SAVE_FAILED_TEXT);
    }
  };

  const disconnect = async () => {
    setConfirmOff(false);
    setBusy(true);
    setError(null);
    try {
      await service.disconnect();
      setLoad({ state: 'ready', conn: await service.get() });
    } catch {
      setError(SAVE_FAILED_TEXT);
    } finally {
      setBusy(false);
    }
  };

  const card = { backgroundColor: c.card, borderRadius: t.radius.card, padding: t.space.md, gap: t.space.md };
  const stateError = conn.connected && conn.status === 'error' ? REJECTED_TEXT : null;

  return (
    <SafeAreaView style={[styles.flex, { backgroundColor: c.surface }]}>
      <TopBar title="Фіскальні чеки" onBack={onBack} />
      <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={{ paddingHorizontal: t.space.lg, paddingBottom: t.space.lg, gap: t.space.lg }} keyboardShouldPersistTaps="handled">
          {error ?? stateError ? <Banner kind="error" icon="error" text={error ?? stateError ?? ''} /> : null}
          <Banner kind="info" icon="receipt_long" text="Після кожної оплати система видає чек через вашу касу Checkbox." />
          <View style={card}>
            <Text style={[t.type.titleMedium, { color: c.onSurface }]}>{working ? 'Каса Checkbox підключена' : 'Не підключено'}</Text>
            {working ? (
              <View style={[styles.row, { gap: t.space.md }]}>
                <Text style={[styles.flex, t.type.bodyLarge, { color: c.onSurface }]}>Видавати чеки</Text>
                <Toggle value={conn.enabled} onValueChange={(next) => void toggle(next)} accessibilityLabel="Видавати чеки" />
              </View>
            ) : (
              <View style={{ gap: t.space.sm }}>
                <TextField
                  label="Ключ ліцензії каси"
                  accessibilityLabel="Ключ ліцензії каси"
                  value={licenseKey}
                  onChangeText={setLicenseKey}
                  autoCapitalize="none"
                  autoCorrect={false}
                  secureTextEntry
                  maxLength={128}
                />
                <TextField
                  label="PIN-код касира"
                  accessibilityLabel="PIN-код касира"
                  value={pinCode}
                  onChangeText={setPinCode}
                  keyboardType="number-pad"
                  secureTextEntry
                  maxLength={16}
                />
              </View>
            )}
          </View>
          {conn.connected ? (
            <AppButton variant="text" label="Відключити касу" color={c.error} onPress={() => setConfirmOff(true)} disabled={busy} />
          ) : null}
        </ScrollView>
      </KeyboardAvoidingView>
      {working ? null : (
        <View style={{ padding: t.space.lg }}>
          <AppButton label="Підключити" onPress={() => void connect()} loading={busy} disabled={busy || !validFiscalConnect(input)} />
        </View>
      )}
      <ConfirmDialog
        visible={confirmOff}
        title="Відключити касу?"
        text="Система перестане видавати чеки, ключ і PIN-код буде видалено. Видані чеки залишаться в журналі."
        icon="receipt_long"
        confirmLabel="Відключити"
        destructive
        onConfirm={() => void disconnect()}
        onCancel={() => setConfirmOff(false)}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  center: { alignItems: 'center', justifyContent: 'center' },
  row: { flexDirection: 'row', alignItems: 'center' },
});
