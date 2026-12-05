import { Redirect, useIsFocused, useRouter } from 'expo-router';
import { useAuth } from '../../../data/auth';
import { backend } from '../../../data/mockStore';
import { MenuScreen } from '../../../features/menu/MenuScreen';

export default function AdminMenu() {
  const router = useRouter();
  const { session } = useAuth();
  const focused = useIsFocused();
  if (session?.role !== 'admin') return <Redirect href="/lots" />;
  return (
    <MenuScreen
      // Повернення з «Позиції меню» перечитує список.
      key={focused ? 'focused' : 'blurred'}
      service={backend.menu}
      onOpenItem={(id) => router.push(`/menu/${id}`)}
      onAddManual={() => router.push('/menu/new')}
      onConnectPos={() => router.push('/pos')}
    />
  );
}
