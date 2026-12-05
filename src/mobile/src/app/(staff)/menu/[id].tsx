import { Redirect, useLocalSearchParams, useRouter } from 'expo-router';
import { useAuth } from '../../../data/auth';
import { backend } from '../../../data/mockStore';
import { MenuItemScreen } from '../../../features/menu/MenuItemScreen';

/** «Позиція меню»; `/menu/new` — нова позиція вручну. */
export default function MenuItemRoute() {
  const router = useRouter();
  const { session } = useAuth();
  const { id } = useLocalSearchParams<{ id: string }>();
  if (session?.role !== 'admin') return <Redirect href="/lots" />;
  return <MenuItemScreen itemId={id} service={backend.menu} onBack={() => router.back()} onSaved={() => router.back()} />;
}
