import { useRouter } from 'expo-router';
import { StyleSheet } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { TopBar } from '../../../components/ui';
import { useOrders } from '../../../features/orders/OrdersProvider';
import { PendingOrdersList } from '../../../features/orders/PendingOrdersList';
import { useTheme } from '../../../theme';
import { ConnectionBanner } from '../../../features/offline/ConnectionBanner';

/** Окремий екран «Очікують видачі» (відкривається кнопкою на сканері «Видачі»). */
export default function PendingOrders() {
  const router = useRouter();
  const t = useTheme();
  const { pending, loaded } = useOrders();
  return (
    <SafeAreaView style={[styles.flex, { backgroundColor: t.colors.screen }]}>
      <TopBar title={pending.length > 0 ? `Очікують видачі · ${pending.length}` : 'Очікують видачі'} onBack={() => router.back()} />
      <ConnectionBanner />
      <PendingOrdersList orders={pending} loaded={loaded} onOpen={(id) => router.push(`/orders/${id}`)} bottomInset={t.space.lg} />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({ flex: { flex: 1 } });
