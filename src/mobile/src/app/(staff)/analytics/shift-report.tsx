import { Redirect, useRouter } from 'expo-router';
import { useAuth } from '../../../data/auth';
import { analyticsService } from '../../../data/services';
import { ShiftReportScreen } from '../../../features/analytics/ShiftReportScreen';

/** «Звіт за зміну» — лише для адміністратора; «Назад» і «Закрити» ведуть на «Аналітику». */
export default function ShiftReport() {
  const router = useRouter();
  const { session } = useAuth();
  if (session?.role !== 'admin') return <Redirect href="/lots" />;
  return <ShiftReportScreen service={analyticsService} onBack={() => router.back()} onClose={() => router.dismissTo('/analytics')} />;
}
