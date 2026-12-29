import { useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Banner, ConfirmDialog, TopBar } from '../../../components/ui';
import type { OperatorNetworkService } from '../../../data/network';
import { useTheme } from '../../../theme';
import { SettingsDivider, SettingsRow } from '../../profile/SettingsRow';

/** Власник мережі для оператора: «Скинути пароль» і «Вимкнути власника» (FR-NET-03). */
export function NetworkOwnerScreen({
  service,
  networkId,
  owner,
  onBack,
  onResetPassword,
  onDeactivated,
}: {
  service: OperatorNetworkService;
  networkId: string;
  owner: { id: string; name: string; login: string };
  onBack: () => void;
  onResetPassword: () => void;
  onDeactivated: () => void;
}) {
  const t = useTheme();
  const c = t.colors;
  const [confirm, setConfirm] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const deactivate = async () => {
    setConfirm(false);
    setProblem(null);
    try {
      await service.deactivateOwner(networkId, owner.id);
      onDeactivated();
    } catch {
      setProblem('Не вдалося вимкнути власника. Перевірте звʼязок і спробуйте ще раз.');
    }
  };

  return (
    <SafeAreaView edges={['top']} style={[styles.flex, { backgroundColor: c.screen }]}>
      <TopBar title={owner.name} onBack={onBack} />
      <ScrollView contentContainerStyle={{ paddingHorizontal: t.space.lg, paddingBottom: t.space.xl, gap: t.space.md }}>
        {problem ? <Banner kind="error" icon="error" text={problem} /> : null}
        <View style={{ backgroundColor: c.card, borderRadius: t.radius.card, paddingVertical: t.space.xs }}>
          <SettingsRow icon="person" title="Власник мережі" subtitle={owner.login} />
          <SettingsDivider />
          <SettingsRow icon="key" title="Скинути пароль" onPress={onResetPassword} />
        </View>
        <View style={{ backgroundColor: c.card, borderRadius: t.radius.card, paddingVertical: t.space.xs }}>
          <SettingsRow icon="person_off" title="Вимкнути власника" tone="error" onPress={() => setConfirm(true)} />
        </View>
      </ScrollView>
      <ConfirmDialog
        visible={confirm}
        title="Вимкнути власника?"
        text={`${owner.name} не зможе увійти. Усі входи цього облікового запису буде завершено.`}
        emphasis={owner.name}
        icon="person_off"
        confirmLabel="Вимкнути"
        destructive
        onConfirm={() => void deactivate()}
        onCancel={() => setConfirm(false)}
        testID="deactivate-confirm"
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({ flex: { flex: 1 } });
