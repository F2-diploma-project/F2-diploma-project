import { Tabs, usePathname, useRouter } from 'expo-router';
import { BottomNav, CameraFab, type NavItem } from '../../../components/ui';
import { BottomNavFabAbove } from '../../../components/ui/BottomNav';
import { useAuth, type StaffRole } from '../../../data/auth';
import { useOrders } from '../../../features/orders/OrdersProvider';

const LOTS: NavItem = { key: 'lots', label: 'Лоти', icon: 'sell' };
const PICKUP: NavItem = { key: 'pickup', label: 'Видача', icon: 'qr_code_scanner' };

/** Пункти навігації за роллю: касир — 3, адміністратор — 5 («Ще» = налаштування). */
const ITEMS: Record<StaffRole, NavItem[]> = {
  cashier: [LOTS, PICKUP, { key: 'profile', label: 'Профіль', icon: 'person' }],
  admin: [LOTS, PICKUP, { key: 'menu', label: 'Меню', icon: 'menu_book' }, { key: 'analytics', label: 'Аналітика', icon: 'insert_chart' }, { key: 'more', label: 'Ще', icon: 'settings' }],
};

function StaffTabBar({ role }: { role: StaffRole }) {
  const pathname = usePathname();
  const router = useRouter();
  const { pendingCount } = useOrders();
  // Цифра на «Видачі» — скільки замовлень на сьогодні чекає видачі (рішення Марії, 2026-12-15).
  const items = ITEMS[role].map((i) => (i.key === PICKUP.key ? { ...i, badge: pendingCount, badgeLabel: 'очікують видачі' } : i));
  const active = items.find((i) => pathname.startsWith(`/${i.key}`))?.key ?? 'lots';
  return (
    <BottomNav
      items={items}
      active={active}
      onPress={(key) => router.navigate(`/${key}` as '/lots')}
      accessory={<CameraFab onPress={() => router.push('/snap/camera')} />}
      accessoryAbove={role === 'admin'}
    />
  );
}

/** Вкладки персоналу з висячою нижньою навігацією; набір пунктів залежить від ролі. */
export default function TabsLayout() {
  const { session } = useAuth();
  // Оператор сюди не потрапляє: його веде `(staff)/_layout` на «Заклади».
  const role: StaffRole = session?.role === 'admin' ? 'admin' : 'cashier';
  return (
    <BottomNavFabAbove value={role === 'admin'}>
      <Tabs screenOptions={{ headerShown: false }} tabBar={() => <StaffTabBar role={role} />}>
        <Tabs.Screen name="lots" />
        <Tabs.Screen name="pickup" />
        <Tabs.Screen name="profile" />
        <Tabs.Screen name="menu" />
        <Tabs.Screen name="analytics" />
        <Tabs.Screen name="more" />
      </Tabs>
    </BottomNavFabAbove>
  );
}
