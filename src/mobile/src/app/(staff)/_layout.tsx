import { Redirect, Stack, usePathname, useRouter } from 'expo-router';
import { BottomNavFabAbove, useBottomNavInset } from '../../components/ui/BottomNav';
import { useAuth } from '../../data/auth';
import { ordersService } from '../../data/services';
import { NewOrderToast } from '../../features/orders/NewOrderToast';
import { OrdersProvider, useOrders } from '../../features/orders/OrdersProvider';

/** Картка «Нове замовлення» поверх усіх екранів персоналу, над нижньою навігацією. */
function NewOrderToastHost() {
  const { fresh, clearFresh } = useOrders();
  const pathname = usePathname();
  const router = useRouter();
  const bottom = useBottomNavInset();
  return (
    <NewOrderToast
      fresh={fresh}
      pathname={pathname}
      bottom={bottom}
      onDone={clearFresh}
      onOpen={(orderId) => (orderId ? router.push(`/orders/${orderId}`) : router.navigate('/pickup'))}
    />
  );
}

/**
 * Усі екрани персоналу доступні лише після входу і лише працівникам закладу (оператора веде на «Заклади»). Над стеком — опитування замовлень, тож його бачать вкладки,
 * видача, деталі й картка-сповіщення; `key` за логіном скидає стан при зміні сесії.
 */
export default function StaffLayout() {
  const { session } = useAuth();
  if (!session) return <Redirect href="/login" />;
  if (session.role === 'operator') return <Redirect href="/venues" />;
  return (
    <OrdersProvider key={session.login} service={ordersService}>
      <Stack screenOptions={{ headerShown: false }} />
      <BottomNavFabAbove value={session.role === 'admin'}>
        <NewOrderToastHost />
      </BottomNavFabAbove>
    </OrdersProvider>
  );
}
