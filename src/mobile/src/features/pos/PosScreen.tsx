import { StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { EmptyState, TopBar } from '../../components/ui';
import { useTheme } from '../../theme';

/** «Каса» — тимчасово: екрани підключення каси й імпорту залишків (Figma 09–12) ще не зроблено. */
export function PosScreen({ onBack }: { onBack: () => void }) {
  const { colors } = useTheme();
  return (
    <SafeAreaView style={[styles.flex, { backgroundColor: colors.screen }]}>
      <TopBar title="Каса" onBack={onBack} />
      <View style={styles.center}>
        <EmptyState icon="point_of_sale" title="Екран у розробці" text="Підключення каси Poster або Syrve й розклад імпорту залишків зʼявляться в наступних кроках." />
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({ flex: { flex: 1 }, center: { flex: 1, justifyContent: 'center', paddingBottom: 120 } });
