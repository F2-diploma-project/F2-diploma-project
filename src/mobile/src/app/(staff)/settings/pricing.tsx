import { Redirect, useRouter } from 'expo-router';
import { useAuth } from '../../../data/auth';
import { pricingService } from '../../../data/services';
import { PricingSettingsScreen } from '../../../features/profile/PricingSettingsScreen';

/** «Ціни лотів»: знижка закладу й мінімальна націнка — лише адміністратор. */
export default function PricingRoute() {
  const router = useRouter();
  const { session } = useAuth();
  if (session?.role !== 'admin') return <Redirect href="/lots" />;
  return <PricingSettingsScreen service={pricingService} onBack={() => router.back()} onSaved={() => router.back()} />;
}
