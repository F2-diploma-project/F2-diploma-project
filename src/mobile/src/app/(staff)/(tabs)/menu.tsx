import { Redirect, useIsFocused, useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect } from 'react';
import { useAuth } from '../../../data/auth';
import { menuService, posService } from '../../../data/services';
import { MenuScreen } from '../../../features/menu/MenuScreen';

export default function AdminMenu() {
  const router = useRouter();
  const { session } = useAuth();
  const focused = useIsFocused();
  const { deleted } = useLocalSearchParams<{ deleted?: string }>();
  // Сповіщення «Позицію видалено.» — один раз: після показу прибираємо параметр, щоб повернення не показувало його знову.
  useEffect(() => {
    if (deleted) router.setParams({ deleted: undefined });
  }, [deleted, router]);
  if (session?.role !== 'admin') return <Redirect href="/lots" />;
  return (
    <MenuScreen
      // Повернення з «Позиції меню» перечитує список.
      key={focused ? 'focused' : 'blurred'}
      service={menuService} posService={posService}
      notice={deleted ? 'Позицію видалено.' : undefined}
      onOpenItem={(id) => router.push(`/menu/${id}`)}
      onAddManual={() => router.push('/menu/new')}
      onConnectPos={() => router.push('/pos')}
      onManageCategories={() => router.push('/menu/categories')}
    />
  );
}
