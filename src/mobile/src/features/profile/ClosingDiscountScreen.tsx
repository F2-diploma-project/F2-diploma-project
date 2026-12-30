import { useEffect, useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { AppButton, BottomActions, Banner, EmptyState, TextField, Toggle, TopBar } from '../../components/ui';
import { CLOSING_STEPS_MAX, hasStepErrors, normalizeTime, validateSteps, type ClosingDiscountService } from '../../data/closingDiscount';
import { parsePercent, PricingError, type PricingErrorCode } from '../../data/pricing';
import { FORBIDDEN_TEXT } from '../../data/staff';
import { useTheme } from '../../theme';

type Load = { state: 'loading' } | { state: 'error'; code: PricingErrorCode } | { state: 'ready' };
interface StepDraft {
  key: number;
  time: string;
  percent: string;
}

const TITLE = 'Знижка до закриття';
const SWITCH = 'Знижувати ціну ввечері';
const EXPLAIN = 'У вказаний час ціна лотів знижується від ціни меню, але не нижче собівартості. Лот-сюрприз не змінюється.';
const codeOf = (e: unknown): PricingErrorCode => (e instanceof PricingError ? e.code : 'NETWORK');

function saveErrorText(code: PricingErrorCode): string {
  if (code === 'FORBIDDEN') return FORBIDDEN_TEXT;
  if (code === 'VALIDATION') return 'Не вдалося зберегти розклад. Перевірте час і знижку.';
  return 'Не вдалося зберегти. Перевірте звʼязок і спробуйте ще раз.';
}

/** «Знижка до закриття» (PRD 6): вечірні кроки знижки закладу — до трьох, «час + %». Лише адміністратор. */
export function ClosingDiscountScreen({ service, onBack, onSaved }: { service: ClosingDiscountService; onBack: () => void; onSaved: () => void }) {
  const t = useTheme();
  const c = t.colors;
  const [load, setLoad] = useState<Load>({ state: 'loading' });
  const [reloadKey, setReloadKey] = useState(0);
  const [enabled, setEnabled] = useState(false);
  const [steps, setSteps] = useState<StepDraft[]>([]);
  const [nextKey, setNextKey] = useState(1);
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    service.get().then(
      (value) => {
        if (!alive) return;
        setEnabled(value.enabled);
        setSteps(value.steps.map((s, i) => ({ key: i + 1, time: s.starts_at, percent: String(s.percent) })));
        setNextKey(value.steps.length + 1);
        setLoad({ state: 'ready' });
      },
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
        <TopBar title={TITLE} onBack={onBack} />
        <View style={[styles.flex, styles.center]}>
          {load.state === 'loading' ? (
            <ActivityIndicator accessibilityLabel="Завантажуємо" color={c.primary} size="large" />
          ) : (
            <EmptyState
              icon={forbidden ? 'error' : 'cloud_off'}
              title={forbidden ? 'Немає доступу' : 'Немає звʼязку'}
              text={forbidden ? FORBIDDEN_TEXT : 'Не вдалося відкрити розклад знижки. Перевірте звʼязок і спробуйте ще раз.'}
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

  const values = steps.map((s) => ({ starts_at: normalizeTime(s.time), percent: parsePercent(s.percent) }));
  const errors = validateSteps(values);
  const change = (key: number, patch: Partial<StepDraft>) => setSteps((all) => all.map((s) => (s.key === key ? { ...s, ...patch } : s)));
  const add = () => {
    setSteps((all) => [...all, { key: nextKey, time: '', percent: '' }]);
    setNextKey((k) => k + 1);
  };

  const save = async () => {
    setTouched(true);
    setError(null);
    if (hasStepErrors(errors)) return;
    setBusy(true);
    try {
      await service.save({ enabled, steps: values });
      onSaved();
    } catch (e) {
      setError(saveErrorText(codeOf(e)));
    } finally {
      setBusy(false);
    }
  };

  return (
    <SafeAreaView style={[styles.flex, { backgroundColor: c.surface }]}>
      <TopBar title={TITLE} onBack={onBack} />
      <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={{ paddingHorizontal: t.space.lg, paddingBottom: t.space.lg, gap: t.space.lg }} keyboardShouldPersistTaps="handled">
          {error ? <Banner kind="error" icon="error" text={error} /> : <Banner kind="info" icon="schedule" text={EXPLAIN} />}
          <View style={[styles.row, { gap: t.space.md }]}>
            <Text style={[styles.flex, t.type.titleMedium, { color: c.onSurface }]}>{SWITCH}</Text>
            <Toggle value={enabled} onValueChange={setEnabled} accessibilityLabel={SWITCH} />
          </View>
          {steps.map((step, i) => {
            const n = i + 1;
            return (
              <View key={step.key} style={{ gap: t.space.sm }}>
                <View style={[styles.row, styles.top, { gap: t.space.sm }]}>
                  <TextField
                    background="surface"
                    label="Час"
                    accessibilityLabel={`Час, крок ${n}`}
                    placeholder="20:00"
                    value={step.time}
                    onChangeText={(time) => change(step.key, { time })}
                    keyboardType="numbers-and-punctuation"
                    maxLength={5}
                    error={touched ? errors[i]?.starts_at : null}
                    containerStyle={styles.flex}
                  />
                  <TextField
                    background="surface"
                    label="Знижка, %"
                    accessibilityLabel={`Знижка, %, крок ${n}`}
                    value={step.percent}
                    onChangeText={(percent) => change(step.key, { percent })}
                    keyboardType="number-pad"
                    maxLength={2}
                    error={touched ? errors[i]?.percent : null}
                    containerStyle={styles.flex}
                  />
                </View>
                <AppButton
                  variant="text"
                  size="medium"
                  label="Прибрати крок"
                  accessibilityLabel={`Прибрати крок ${n}`}
                  onPress={() => setSteps((all) => all.filter((s) => s.key !== step.key))}
                />
              </View>
            );
          })}
          {steps.length < CLOSING_STEPS_MAX ? <AppButton variant="outlined" size="medium" icon="add" label="Додати крок" onPress={add} /> : null}
        </ScrollView>
      </KeyboardAvoidingView>
      <BottomActions>
        <AppButton label="Зберегти" onPress={save} loading={busy} disabled={busy} />
      </BottomActions>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  center: { alignItems: 'center', justifyContent: 'center' },
  row: { flexDirection: 'row', alignItems: 'center' },
  top: { alignItems: 'flex-start' },
});
