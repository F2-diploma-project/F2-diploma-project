import { Redirect, useRouter } from 'expo-router';
import { useAuth } from '../../../../data/auth';
import { staffService } from '../../../../data/services';
import { NewCashierScreen } from '../../../../features/staff/NewCashierScreen';

export default function NewCashier() {
  const router = useRouter();
  const { session } = useAuth();
  if (session?.role !== 'admin') return <Redirect href="/lots" />;
  return (
    <NewCashierScreen
      service={staffService}
      onClose={() => router.back()}
      onCreated={(s) => router.dismissTo({ pathname: '/settings/staff', params: { added: s.display_name } })}
    />
  );
}
