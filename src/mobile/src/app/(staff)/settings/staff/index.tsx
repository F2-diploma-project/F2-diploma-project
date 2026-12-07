import { Redirect, useIsFocused, useLocalSearchParams, useRouter } from 'expo-router';
import { useAuth } from '../../../../data/auth';
import { backend } from '../../../../data/mockStore';
import { StaffScreen } from '../../../../features/staff/StaffScreen';

/** «Персонал» — лише для адміністратора. */
export default function StaffList() {
  const router = useRouter();
  const { session } = useAuth();
  const focused = useIsFocused();
  const { added } = useLocalSearchParams<{ added?: string }>();
  if (session?.role !== 'admin') return <Redirect href="/lots" />;
  return (
    <StaffScreen
      key={focused ? 'focused' : 'blurred'}
      service={backend.staff}
      added={added}
      onBack={() => (router.canGoBack() ? router.back() : router.replace('/more'))}
      onAdd={() => router.push('/settings/staff/new')}
      onOpen={(id) => router.push(`/settings/staff/${id}`)}
    />
  );
}
