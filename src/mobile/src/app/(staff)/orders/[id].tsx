import { useLocalSearchParams, useRouter } from 'expo-router';
import { useAuth } from '../../../data/auth';
import { ordersService } from '../../../data/services';
import { OrderDetailsScreen } from '../../../features/orders/OrderDetailsScreen';

/** Деталі замовлення — з картки «Нове замовлення» чи зі списку «Очікують видачі». */
export default function OrderDetails() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { session } = useAuth();
  return (
    <OrderDetailsScreen
      service={ordersService}
      orderId={String(id)}
      isAdmin={session?.role === 'admin'}
      onClose={() => router.back()}
      onScan={() => router.dismissTo('/pickup')}
      onManual={() => router.replace('/redeem/code')}
    />
  );
}
