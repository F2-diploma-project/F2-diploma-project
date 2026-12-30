import { useEffect, useState } from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Banner, ConfirmDialog, EmptyState, Toast, TopBar } from '../../components/ui';
import { plural } from '../../data/format';
import { ruleLabel, type NetworkService, type NetworkVenue } from '../../data/network';
import type { ClosingDiscount } from '../../data/closingDiscount';
import { useTheme } from '../../theme';
import { SettingsRow } from '../profile/SettingsRow';

interface Source {
  venue: NetworkVenue;
  rule: ClosingDiscount;
}

type Load = { state: 'loading' } | { state: 'error' } | { state: 'ready'; sources: Source[] };

const points = (n: number) => `${n} ${plural(n, ['точку', 'точки', 'точок'])}`;

/**
 * «Знижка до закриття для всіх точок» (PRD 7, FR-NET-11): власник вибирає точку-джерело, підтверджує —
 * і її правило записується в усі інші точки мережі.
 */
export function CopyDiscountScreen({ service, onBack, onClose }: { service: NetworkService; onBack: () => void; onClose: () => void }) {
  const t = useTheme();
  const c = t.colors;
  const [load, setLoad] = useState<Load>({ state: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const [confirm, setConfirm] = useState<Source | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [done, setDone] = useState<number | null>(null);

  useEffect(() => {
    let alive = true;
    Promise.all([service.network(), service.closingDiscounts()]).then(
      ([network, rules]) => {
        if (!alive) return;
        const byVenue = new Map(rules.map((r) => [r.venue_id, r.rule]));
        setLoad({ state: 'ready', sources: network.venues.map((venue) => ({ venue, rule: byVenue.get(venue.id) ?? { enabled: false, steps: [] } })) });
      },
      () => alive && setLoad({ state: 'error' }),
    );
    return () => {
      alive = false;
    };
  }, [service, attempt]);

  const others = load.state === 'ready' ? load.sources.length - 1 : 0;

  const copy = async (source: Source) => {
    setConfirm(null);
    setBusy(true);
    setFailed(false);
    setDone(null);
    try {
      const result = await service.copyClosingDiscount(source.venue.id);
      setDone(result.updated_venues_count);
      setAttempt((n) => n + 1);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };

  let body: React.ReactNode;
  if (load.state === 'loading') {
    body = (
      <View style={styles.center}>
        <ActivityIndicator accessibilityLabel="Завантажуємо" color={c.primary} size="large" />
      </View>
    );
  } else if (load.state === 'error') {
    body = (
      <View style={styles.center}>
        <EmptyState icon="cloud_off" title="Немає звʼязку" text="Не вдалося завантажити правила точок. Перевірте звʼязок і спробуйте ще раз." actionLabel="Спробувати ще раз" onAction={() => setAttempt((n) => n + 1)} />
      </View>
    );
  } else {
    body = (
      <ScrollView contentContainerStyle={{ paddingHorizontal: t.space.lg, paddingBottom: t.space.xl, gap: t.space.sm }}>
        <Text style={[t.type.bodyLarge, { color: c.onSurface, paddingBottom: t.space.sm }]}>Виберіть точку, правило якої буде записано в усі інші точки мережі.</Text>
        {failed ? <Banner kind="error" icon="error" text="Не вдалося записати правило. Перевірте звʼязок і спробуйте ще раз." /> : null}
        {load.sources.map((source) => (
          <View key={source.venue.id} testID="discount-source" style={{ backgroundColor: c.card, borderRadius: t.radius.card, paddingVertical: t.space.xs }}>
            <SettingsRow icon="schedule" title={source.venue.name} subtitle={ruleLabel(source.rule)} onPress={busy ? undefined : () => setConfirm(source)} />
          </View>
        ))}
        {busy ? <ActivityIndicator accessibilityLabel="Завантажуємо" color={c.primary} /> : null}
      </ScrollView>
    );
  }

  return (
    <SafeAreaView edges={['top']} style={[styles.flex, { backgroundColor: c.screen }]}>
      <TopBar title="Знижка до закриття для всіх точок" onBack={onBack} onClose={onClose} />
      {body}
      <View pointerEvents="box-none" style={[styles.footer, { bottom: t.space.xl, paddingHorizontal: t.space.lg }]}>
        {done !== null ? <Toast text={`Правило записано в ${points(done)}`} /> : null}
      </View>
      <ConfirmDialog
        visible={confirm !== null}
        title="Замінити правило в інших точках?"
        text={confirm ? `${confirm.venue.name}\nПравило буде записано в ${points(others)}. Їхні поточні правила буде замінено.` : ''}
        emphasis={confirm?.venue.name}
        icon="schedule"
        confirmLabel="Замінити"
        onConfirm={() => confirm && void copy(confirm)}
        onCancel={() => setConfirm(null)}
        testID="copy-confirm"
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingBottom: 160 },
  footer: { position: 'absolute', left: 0, right: 0 },
});
