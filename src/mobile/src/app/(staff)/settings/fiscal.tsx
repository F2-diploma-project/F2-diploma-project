import { Redirect, useRouter } from 'expo-router';
import { useAuth } from '../../../data/auth';
import { fiscalService } from '../../../data/services';
import { FiscalScreen } from '../../../features/fiscal/FiscalScreen';

/** «Фіскальні чеки»: каса Checkbox закладу — лише адміністратор. */
export default function FiscalRoute() {
  const router = useRouter();
  const { session } = useAuth();
  if (session?.role !== 'admin') return <Redirect href="/lots" />;
  return <FiscalScreen service={fiscalService} onBack={() => router.back()} />;
}
