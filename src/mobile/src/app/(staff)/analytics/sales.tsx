import { Redirect, useRouter } from 'expo-router';
import { useAuth } from '../../../data/auth';
import { analyticsService } from '../../../data/services';
import { SalesJournalScreen } from '../../../features/analytics/SalesJournalScreen';

/** «Журнал продажів» — лише для адміністратора; «Назад» і «Закрити» ведуть на «Аналітику». */
export default function SalesJournal() {
  const router = useRouter();
  const { session } = useAuth();
  if (session?.role !== 'admin') return <Redirect href="/lots" />;
  return <SalesJournalScreen service={analyticsService} onBack={() => router.back()} onClose={() => router.dismissTo('/analytics')} onOpenOrder={(id) => router.push(`/orders/${id}`)} />;
}
