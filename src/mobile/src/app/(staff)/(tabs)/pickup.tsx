import { useIsFocused, useRouter } from 'expo-router';
import { FIXTURE_ORDERS } from '../../../data/mockStore';
import { dataSource } from '../../../data/services';
import { useOrders } from '../../../features/orders/OrdersProvider';
import { ScannerScreen } from '../../../features/pickup/ScannerScreen';
import { pickupSession } from '../../../features/pickup/session';

export default function CashierPickup() {
  const router = useRouter();
  const focused = useIsFocused();
  const { pendingCount } = useOrders();
  return (
    <ScannerScreen
      active={focused}
      onScanned={(ref) => {
        pickupSession.setRef(ref);
        router.push('/redeem/order');
      }}
      onManual={() => router.push('/redeem/code')}
      devToken={__DEV__ && dataSource.kind === 'mock' ? FIXTURE_ORDERS.awaiting.token : undefined}
      pending={{ count: pendingCount, onOpen: () => router.push('/orders') }}
    />
  );
}
