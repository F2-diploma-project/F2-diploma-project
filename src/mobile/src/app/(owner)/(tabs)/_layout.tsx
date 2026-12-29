import { Tabs, usePathname, useRouter } from 'expo-router';
import { BottomNav, type NavItem } from '../../../components/ui';

const ITEMS: NavItem[] = [
  { key: 'network', label: 'Мережа', icon: 'insert_chart' },
  { key: 'points', label: 'Точки', icon: 'storefront' },
  { key: 'owner-profile', label: 'Профіль', icon: 'person' },
];

function OwnerTabBar() {
  const pathname = usePathname();
  const router = useRouter();
  const active = ITEMS.find((i) => pathname.startsWith(`/${i.key}`))?.key ?? 'network';
  return <BottomNav items={ITEMS} active={active} onPress={(key) => router.navigate(`/${key}` as '/network')} />;
}

/** Вкладки власника мережі: «Мережа · Точки · Профіль» — висяча навігація на 3 пункти, без кнопки камери. */
export default function OwnerTabsLayout() {
  return (
    <Tabs screenOptions={{ headerShown: false }} tabBar={() => <OwnerTabBar />}>
      <Tabs.Screen name="network" />
      <Tabs.Screen name="points" />
      <Tabs.Screen name="owner-profile" />
    </Tabs>
  );
}
