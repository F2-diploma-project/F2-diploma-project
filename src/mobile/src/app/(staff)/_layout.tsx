import { Redirect, Stack } from 'expo-router';
import { useAuth } from '../../data/auth';
import { ordersService } from '../../data/services';
import { OrdersProvider } from '../../features/orders/OrdersProvider';

/**
 * Усі екрани персоналу доступні лише після входу. Над стеком — опитування замовлень, тож його бачать вкладки,
 * видача й деталі; `key` за логіном скидає стан при зміні сесії.
 */
export default function StaffLayout() {
  const { session } = useAuth();
  if (!session) return <Redirect href="/login" />;
  return (
    <OrdersProvider key={session.login} service={ordersService}>
      <Stack screenOptions={{ headerShown: false }} />
    </OrdersProvider>
  );
}
