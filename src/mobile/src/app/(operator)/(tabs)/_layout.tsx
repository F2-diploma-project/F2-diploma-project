import { Tabs, usePathname, useRouter } from 'expo-router';
import { BottomNav, type NavItem } from '../../../components/ui';

const ITEMS: NavItem[] = [
  { key: 'venues', label: 'Заклади', icon: 'storefront' },
  { key: 'keys', label: 'Ключі', icon: 'key' },
  { key: 'account', label: 'Профіль', icon: 'person' },
];

function OperatorTabBar() {
  const pathname = usePathname();
  const router = useRouter();
  const active = ITEMS.find((i) => pathname.startsWith(`/${i.key}`))?.key ?? 'venues';
  return <BottomNav items={ITEMS} active={active} onPress={(key) => router.navigate(`/${key}` as '/venues')} />;
}

/** Вкладки оператора: «Заклади · Ключі · Профіль» — висяча навігація на 3 пункти, без кнопки камери. */
export default function OperatorTabsLayout() {
  return (
    <Tabs screenOptions={{ headerShown: false }} tabBar={() => <OperatorTabBar />}>
      <Tabs.Screen name="venues" />
      <Tabs.Screen name="keys" />
      <Tabs.Screen name="account" />
    </Tabs>
  );
}
