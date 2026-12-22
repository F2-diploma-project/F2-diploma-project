import { Redirect, useRouter } from 'expo-router';
import { useAuth } from '../../../data/auth';
import { analyticsService } from '../../../data/services';
import { AnalyticsScreen } from '../../../features/analytics/AnalyticsScreen';

const ROUTES = { sales: '/analytics/sales', shift: '/analytics/shift-report', export: '/analytics/export' } as const;

export default function AdminAnalytics() {
  const { session } = useAuth();
  const router = useRouter();
  if (session?.role !== 'admin') return <Redirect href="/lots" />;
  return <AnalyticsScreen service={analyticsService} onOpen={(screen) => router.push(ROUTES[screen])} />;
}
