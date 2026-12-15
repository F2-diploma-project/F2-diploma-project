import { useIsFocused, useRouter } from 'expo-router';
import { useBottomNavInset } from '../../../components/ui/BottomNav';
import { FIXTURE_ORDERS } from '../../../data/mockStore';
import { dataSource } from '../../../data/services';
import { useOrders } from '../../../features/orders/OrdersProvider';
import { PendingOrdersList } from '../../../features/orders/PendingOrdersList';
import { ScannerScreen } from '../../../features/pickup/ScannerScreen';
import { pickupSession } from '../../../features/pickup/session';

export default function CashierPickup() {
  const router = useRouter();
  const focused = useIsFocused();
  const { pending, loaded } = useOrders();
  const bottomInset = useBottomNavInset();
  return (
    <ScannerScreen
      active={focused}
      onScanned={(ref) => {
        pickupSession.setRef(ref);
        router.push('/redeem/order');
      }}
      onManual={() => router.push('/redeem/code')}
      devToken={__DEV__ && dataSource.kind === 'mock' ? FIXTURE_ORDERS.awaiting.token : undefined}
      below={<PendingOrdersList orders={pending} loaded={loaded} onOpen={(id) => router.push(`/orders/${id}`)} bottomInset={bottomInset} />}
    />
  );
}
