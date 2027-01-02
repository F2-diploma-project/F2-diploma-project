import { Redirect, useIsFocused, useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect } from 'react';
import { useAuth } from '../../../../data/auth';
import { menuService } from '../../../../data/services';
import { CategoriesScreen } from '../../../../features/menu/CategoriesScreen';

/** «Категорії меню» — лише для адміністратора (кадр Figma 51). */
export default function CategoriesRoute() {
  const router = useRouter();
  const { session } = useAuth();
  const focused = useIsFocused();
  const { deleted } = useLocalSearchParams<{ deleted?: string }>();
  // «Категорію видалено.» — один раз, як на «Меню».
  useEffect(() => {
    if (deleted) router.setParams({ deleted: undefined });
  }, [deleted, router]);
  if (session?.role !== 'admin') return <Redirect href="/lots" />;
  return (
    <CategoriesScreen
      // Повернення з «Категорії» перечитує список.
      key={focused ? 'focused' : 'blurred'}
      service={menuService}
      notice={deleted ? 'Категорію видалено.' : undefined}
      onBack={() => (router.canGoBack() ? router.back() : router.replace('/menu'))}
      onOpen={(id) => router.push(`/menu/categories/${id}`)}
      onAdd={() => router.push('/menu/categories/new')}
    />
  );
}
