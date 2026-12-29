import { StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { AppButton, EmptyState, TopBar } from '../../components/ui';
import { formatTime } from '../../data/format';
import type { Redemption } from '../../data/pickup';
import { useTheme } from '../../theme';

/** Результат видачі; «Сканувати наступне» повертає до сканера. */
export function IssuedScreen({ redemption, onNext }: { redemption: Redemption; onNext: () => void }) {
  const t = useTheme();
  const c = t.colors;
  const late = redemption.late ? ' після терміну' : '';
  return (
    <SafeAreaView style={[styles.flex, { backgroundColor: c.screen }]}>
      <TopBar title="Замовлення" onClose={onNext} />
      <View style={[styles.center, { paddingHorizontal: t.space.lg }]}>
        <EmptyState
          icon="check_circle"
          title="Видано"
          text={
            redemption.queued === true
              ? 'Видачу збережено на телефоні. Її буде відправлено, щойно зʼявиться звʼязок.'
              : `Замовлення ${redemption.confirmation_code} видано о ${formatTime(redemption.redeemed_at)}${late}. Запис додано в журнал.`
          }
          actions={<AppButton icon="qr_code_scanner" label="Сканувати наступне" onPress={onNext} />}
        />
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
});
