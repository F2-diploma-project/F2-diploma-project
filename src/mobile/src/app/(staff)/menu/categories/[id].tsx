import { Redirect, useLocalSearchParams, useRouter } from 'expo-router';
import { useAuth } from '../../../../data/auth';
import { menuService } from '../../../../data/services';
import { CategoryScreen } from '../../../../features/menu/CategoryScreen';

/** «Категорія»; `/menu/categories/new` — «Нова категорія» (кадри Figma 52–55). */
export default function CategoryRoute() {
  const router = useRouter();
  const { session } = useAuth();
  const { id } = useLocalSearchParams<{ id: string }>();
  if (session?.role !== 'admin') return <Redirect href="/lots" />;
  return (
    <CategoryScreen
      categoryId={id}
      service={menuService}
      onClose={() => router.back()}
      onSaved={() => router.back()}
      onDeleted={() => router.dismissTo({ pathname: '/menu/categories', params: { deleted: '1' } })}
    />
  );
}
