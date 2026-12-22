import { Redirect, useRouter } from 'expo-router';
import { useAuth } from '../../../data/auth';
import { analyticsService } from '../../../data/services';
import { ExportScreen } from '../../../features/analytics/ExportScreen';

/** «Експорт для бухгалтера» — лише для адміністратора; «Назад» і «Закрити» ведуть на «Аналітику». */
export default function AccountantExport() {
  const router = useRouter();
  const { session } = useAuth();
  if (session?.role !== 'admin') return <Redirect href="/lots" />;
  return <ExportScreen service={analyticsService} onBack={() => router.back()} onClose={() => router.dismissTo('/analytics')} />;
}
