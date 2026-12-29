import { Redirect, useRouter } from 'expo-router';
import { useAuth } from '../../../data/auth';
import { closingDiscountService } from '../../../data/services';
import { ClosingDiscountScreen } from '../../../features/profile/ClosingDiscountScreen';

/** «Знижка до закриття»: вечірній розклад знижки — лише адміністратор. */
export default function ClosingDiscountRoute() {
  const router = useRouter();
  const { session } = useAuth();
  if (session?.role !== 'admin') return <Redirect href="/lots" />;
  return <ClosingDiscountScreen service={closingDiscountService} onBack={() => router.back()} onSaved={() => router.back()} />;
}
