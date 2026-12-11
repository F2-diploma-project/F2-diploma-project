import { Redirect, useLocalSearchParams, useRouter } from 'expo-router';
import { useAuth } from '../../../../data/auth';
import { staffService } from '../../../../data/services';
import { CashierScreen } from '../../../../features/staff/CashierScreen';

export default function Cashier() {
  const router = useRouter();
  const { session } = useAuth();
  const { id } = useLocalSearchParams<{ id: string }>();
  if (session?.role !== 'admin') return <Redirect href="/lots" />;
  return <CashierScreen service={staffService} staffId={id} onBack={() => router.back()} onAnonymized={() => router.dismissTo('/settings/staff')} />;
}
