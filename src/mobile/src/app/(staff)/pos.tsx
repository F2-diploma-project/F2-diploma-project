import { Redirect, useRouter } from 'expo-router';
import { useAuth } from '../../data/auth';
import { posService } from '../../data/services';
import { PosScreen } from '../../features/pos/PosScreen';

/** «Каса»: підключення й імпорт залишків. */
export default function PosRoute() {
  const router = useRouter();
  const { session } = useAuth();
  if (session?.role !== 'admin') return <Redirect href="/lots" />;
  return <PosScreen service={posService} onBack={() => router.back()} />;
}
