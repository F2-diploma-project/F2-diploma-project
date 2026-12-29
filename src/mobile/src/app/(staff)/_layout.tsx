import { Redirect, Stack, usePathname, useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { BottomNavFabAbove, useBottomNavInset } from '../../components/ui/BottomNav';
import { useAuth } from '../../data/auth';
import type { PosConnection } from '../../data/pos';
import { offlineAttention, offlineQueue, offlineSync, ordersService, posService } from '../../data/services';
import { OfflineProvider } from '../../features/offline/OfflineProvider';
import { loadNotificationPrefs } from '../../data/settings';
import { NewOrderToast } from '../../features/orders/NewOrderToast';
import { OrdersProvider, useOrders } from '../../features/orders/OrdersProvider';
import { PosErrorToast } from '../../features/pos/PosErrorToast';

/** Як часто адміністраторові перевіряти стан каси (збій чи попередження імпорту). */
const POS_POLL_MS = 60_000;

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

/** Картка про збій імпорту з каси — лише адміністраторові; стан каси опитується раз на хвилину. */
function PosErrorToastHost() {
  const router = useRouter();
  const bottom = useBottomNavInset();
  const [connection, setConnection] = useState<PosConnection | null>(null);
  const [importErrors, setImportErrors] = useState(false);

  useEffect(() => {
    let alive = true;
    const poll = () => {
      // Збій опитування не показуємо: це фонова перевірка, стан каси видно на екрані «Каса».
      Promise.all([posService.get(), loadNotificationPrefs()]).then(
        ([conn, prefs]) => {
          if (!alive) return;
          setConnection(conn);
          setImportErrors(prefs.importErrors);
        },
        () => undefined,
      );
    };
    poll();
    const timer = setInterval(poll, POS_POLL_MS);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, []);

  return <PosErrorToast connection={connection} importErrors={importErrors} bottom={bottom} onOpen={() => router.push('/pos')} />;
}

/** Відправляє чергу видач без звʼязку щоразу, коли сервер відповідає (PRD 8, FR-8.14). */
function OfflineSyncHost() {
  useEffect(() => offlineSync.start(), []);
  return null;
}

/**
 * Усі екрани персоналу доступні лише після входу і лише працівникам закладу (оператора веде на «Заклади»). Над стеком — опитування замовлень, тож його бачать вкладки,
 * видача, деталі й картка-сповіщення; `key` за логіном скидає стан при зміні сесії.
 */
export default function StaffLayout() {
  const { session } = useAuth();
  if (!session) return <Redirect href="/login" />;
  if (session.role === 'operator') return <Redirect href="/venues" />;
  if (session.role === 'owner') return <Redirect href="/network" />;
  return (
    <OfflineProvider sync={offlineSync} attention={offlineAttention}>
      <OfflineSyncHost />
      <OrdersProvider key={`${session.login}:${session.owner?.venueId ?? ''}`} service={ordersService} queue={offlineQueue}>
        <Stack screenOptions={{ headerShown: false }} />
        <BottomNavFabAbove value={session.role === 'admin'}>
          <NewOrderToastHost />
          {session.role === 'admin' ? <PosErrorToastHost /> : null}
        </BottomNavFabAbove>
      </OrdersProvider>
    </OfflineProvider>
  );
}
