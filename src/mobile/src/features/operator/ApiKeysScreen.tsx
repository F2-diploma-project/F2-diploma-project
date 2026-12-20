import { useEffect, useState } from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Icon } from '../../components/icons/Icon';
import { AppButton, Banner, ConfirmDialog, EmptyState, IconChip, ScreenHeader } from '../../components/ui';
import { useBottomNavInset } from '../../components/ui/BottomNav';
import { createdLabel, type ApiKey, type PlatformService } from '../../data/platform';
import { useTheme } from '../../theme';

type Load = { state: 'loading' } | { state: 'ready'; list: ApiKey[] } | { state: 'error' };

/** Мітка ключа: діє — `primary-container`; відкликано — нейтральна. Колір + іконка + текст. */
function KeyLabel({ revoked }: { revoked: boolean }) {
  const t = useTheme();
  const c = t.colors;
  const fg = revoked ? c.onSurfaceVariant : c.onPrimaryContainer;
  return (
    <View style={[styles.pill, { backgroundColor: revoked ? c.surfaceVariant : c.primaryContainer, borderRadius: t.radius.full, gap: t.space.xs }]}>
      <Icon name={revoked ? 'block' : 'check_circle'} color={fg} size={14} />
      <Text style={[t.type.labelSmall, { color: fg }]}>{revoked ? 'Відкликано' : 'Активний'}</Text>
    </View>
  );
}

/**
 * «Ключі» (Figma «07 Ключі»): ключі застосунку покупців (Тема 1); «Відкликати» — з підтвердженням.
 * «Новий ключ» — головна дія, закріплена над навігацією.
 */
export function ApiKeysScreen({ service, onAdd }: { service: PlatformService; onAdd: () => void }) {
  const t = useTheme();
  const c = t.colors;
  const inset = useBottomNavInset();
  const [load, setLoad] = useState<Load>({ state: 'loading' });
  const [confirm, setConfirm] = useState<ApiKey | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  const [reloadKey, setReloadKey] = useState(0);
  useEffect(() => {
    let alive = true;
    service.listApiKeys().then(
      (list) => alive && setLoad({ state: 'ready', list }),
      () => alive && setLoad({ state: 'error' }),
    );
    return () => {
      alive = false;
    };
  }, [service, reloadKey]);
  const reload = () => {
    setLoad({ state: 'loading' });
    setReloadKey((k) => k + 1);
  };

  const revoke = async (key: ApiKey) => {
    setConfirm(null);
    setProblem(null);
    try {
      const updated = await service.revokeApiKey(key.id);
      setLoad((l) => (l.state === 'ready' ? { ...l, list: l.list.map((k) => (k.id === updated.id ? updated : k)) } : l));
    } catch {
      setProblem('Не вдалося відкликати ключ. Перевірте звʼязок і спробуйте ще раз.');
    }
  };

  let body: React.ReactNode;
  if (load.state === 'loading') {
    body = (
      <View style={[styles.flex, styles.center]}>
        <ActivityIndicator color={c.primary} />
      </View>
    );
  } else if (load.state === 'error') {
    body = (
      <View style={[styles.flex, styles.center]}>
        <EmptyState icon="cloud_off" tone="error" title="Не вдалося завантажити ключі" text="Перевірте звʼязок і спробуйте ще раз." actionLabel="Спробувати ще раз" onAction={reload} />
      </View>
    );
  } else {
    body = (
      <ScrollView contentContainerStyle={{ paddingHorizontal: t.space.lg, paddingBottom: inset + t.size.buttonHeight + t.space.md, gap: t.space.sm }}>
        <Banner kind="info" icon="info" text="Ключ відкриває застосунку покупців доступ до лотів. Одночасно діють щонайбільше два ключі." />
        {problem ? <Banner kind="error" icon="error" text={problem} /> : null}
        <View style={{ height: t.space.sm }} />
        {load.list.map((k) => (
          <View key={k.id} style={[styles.row, { backgroundColor: c.card, borderRadius: t.radius.card, padding: t.space.lg, gap: t.space.md }]}>
            <IconChip icon="key" color={c.primary} background={c.primaryContainer} />
            <View style={[styles.flex, { gap: 2 }]}>
              <Text style={[t.type.titleMedium, { color: c.onSurface }]} numberOfLines={1}>{k.name}</Text>
              <Text style={[t.type.bodySmall, { color: c.onSurfaceVariant }]}>{createdLabel(k.created_at)}</Text>
              <View style={{ marginTop: t.space.xs }}>
                <KeyLabel revoked={k.revoked_at !== null} />
              </View>
            </View>
            {k.revoked_at === null ? (
              <AppButton variant="text" size="medium" color={c.error} label="Відкликати" accessibilityLabel={`Відкликати: ${k.name}`} onPress={() => setConfirm(k)} />
            ) : null}
          </View>
        ))}
      </ScrollView>
    );
  }

  return (
    <SafeAreaView edges={['top']} style={[styles.flex, { backgroundColor: c.screen }]}>
      <ScreenHeader title="Ключі" />
      {body}
      <View pointerEvents="box-none" style={[styles.footer, { bottom: inset, paddingHorizontal: t.space.lg }]}>
        <AppButton icon="add" label="Новий ключ" onPress={onAdd} />
      </View>
      <ConfirmDialog
        visible={Boolean(confirm)}
        icon="key"
        destructive
        title="Відкликати ключ?"
        text={confirm ? `${confirm.name} перестане отримувати лоти з наступного запиту. Повернути ключ не можна — лише створити новий.` : ''}
        emphasis={confirm?.name}
        confirmLabel="Відкликати"
        onConfirm={() => confirm && revoke(confirm)}
        onCancel={() => setConfirm(null)}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  center: { alignItems: 'center', justifyContent: 'center' },
  row: { flexDirection: 'row', alignItems: 'center' },
  footer: { position: 'absolute', left: 0, right: 0 },
  pill: { flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', paddingVertical: 2, paddingLeft: 6, paddingRight: 8 },
});
