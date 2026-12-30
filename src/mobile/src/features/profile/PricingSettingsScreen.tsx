import { useEffect, useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Platform, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { AppButton, BottomActions, Banner, EmptyState, TextField, TopBar } from '../../components/ui';
import { parsePercent, PricingError, validatePricing, type PricingErrorCode, type PricingService } from '../../data/pricing';
import { FORBIDDEN_TEXT } from '../../data/staff';
import { useTheme } from '../../theme';

type Load = { state: 'loading' } | { state: 'error'; code: PricingErrorCode } | { state: 'ready' };

const codeOf = (e: unknown): PricingErrorCode => (e instanceof PricingError ? e.code : 'NETWORK');

function saveErrorText(code: PricingErrorCode): string {
  if (code === 'FORBIDDEN') return FORBIDDEN_TEXT;
  if (code === 'VALIDATION') return 'Не вдалося зберегти значення. Перевірте знижку й націнку.';
  return 'Не вдалося зберегти. Перевірте звʼязок і спробуйте ще раз.';
}

/** «Ціни лотів» (Figma «20 Ціни лотів»): знижка закладу й мінімальна націнка над собівартістю. Лише адміністратор. */
export function PricingSettingsScreen({ service, onBack, onSaved }: { service: PricingService; onBack: () => void; onSaved: () => void }) {
  const t = useTheme();
  const c = t.colors;
  const [load, setLoad] = useState<Load>({ state: 'loading' });
  const [reloadKey, setReloadKey] = useState(0);
  const [discount, setDiscount] = useState('');
  const [markup, setMarkup] = useState('');
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    service.get().then(
      (s) => {
        if (!alive) return;
        setDiscount(String(s.lot_discount_percent));
        setMarkup(String(s.min_markup_percent));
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
        <TopBar title="Ціни лотів" onBack={onBack} />
        <View style={[styles.flex, styles.center]}>
          {load.state === 'loading' ? (
            <ActivityIndicator accessibilityLabel="Завантажуємо" color={c.primary} size="large" />
          ) : (
            <EmptyState
              icon={forbidden ? 'error' : 'cloud_off'}
              title={forbidden ? 'Немає доступу' : 'Немає звʼязку'}
              text={forbidden ? FORBIDDEN_TEXT : 'Не вдалося відкрити ціни лотів. Перевірте звʼязок і спробуйте ще раз.'}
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

  const values = { lot_discount_percent: parsePercent(discount), min_markup_percent: parsePercent(markup) };
  const errors = validatePricing(values);

  const save = async () => {
    setTouched(true);
    setError(null);
    if (errors.lot_discount_percent || errors.min_markup_percent) return;
    setBusy(true);
    try {
      await service.update(values);
      onSaved();
    } catch (e) {
      setError(saveErrorText(codeOf(e)));
    } finally {
      setBusy(false);
    }
  };

  return (
    <SafeAreaView style={[styles.flex, { backgroundColor: c.surface }]}>
      <TopBar title="Ціни лотів" onBack={onBack} />
      <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={{ paddingHorizontal: t.space.lg, paddingBottom: t.space.lg, gap: t.space.lg }} keyboardShouldPersistTaps="handled">
          {error ? <Banner kind="error" icon="error" text={error} /> : null}
          <View style={{ gap: t.space.sm }}>
            <TextField
              background="surface"
              label="Знижка закладу, %"
              value={discount}
              onChangeText={setDiscount}
              keyboardType="number-pad"
              maxLength={3}
              error={touched ? errors.lot_discount_percent : null}
              hint="Діє, якщо в позиції меню не задано свою знижку"
            />
            <TextField
              background="surface"
              label="Мінімальна націнка над собівартістю, %"
              value={markup}
              onChangeText={setMarkup}
              keyboardType="number-pad"
              maxLength={3}
              error={touched ? errors.min_markup_percent : null}
              hint="Ціна лота не буде нижчою за собівартість плюс цю націнку"
            />
          </View>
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
});
