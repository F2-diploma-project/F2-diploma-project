import { Redirect, useLocalSearchParams, useRouter } from 'expo-router';
import { useAuth } from '../../../../data/auth';
import { backend } from '../../../../data/mockStore';
import { CashierScreen } from '../../../../features/staff/CashierScreen';

export default function Cashier() {
  const router = useRouter();
  const { session } = useAuth();
  const { id } = useLocalSearchParams<{ id: string }>();
  if (session?.role !== 'admin') return <Redirect href="/lots" />;
  return <CashierScreen service={backend.staff} staffId={id} onBack={() => router.back()} onAnonymized={() => router.dismissTo('/settings/staff')} />;
}
