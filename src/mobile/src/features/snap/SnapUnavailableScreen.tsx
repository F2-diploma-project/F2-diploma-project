import { StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { AppButton, EmptyState, TopBar } from '../../components/ui';
import { useTheme } from '../../theme';

/** Режим сервера: розпізнавання фото на бекенді ще немає — чесно кажемо й пропонуємо чернетку вручну. */
export function SnapUnavailableScreen({ onClose, onManual }: { onClose: () => void; onManual: () => void }) {
  const t = useTheme();
  return (
    <SafeAreaView style={[styles.flex, { backgroundColor: t.colors.screen }]}>
      <TopBar title="Snap & Sell" onClose={onClose} />
      <View style={styles.center}>
        <EmptyState
          icon="no_photography"
          title="Розпізнавання фото поки недоступне"
          text="Сервер ще не вміє розпізнавати страви на фото. Створіть чернетку лота вручну."
          actions={<AppButton variant="tonal" size="medium" icon="edit" label="Створити чернетку вручну" onPress={onManual} />}
        />
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({ flex: { flex: 1 }, center: { flex: 1, justifyContent: 'center' } });
