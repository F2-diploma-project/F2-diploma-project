import { Redirect } from 'expo-router';
import { useAuth } from '../../../data/auth';
import { analyticsService } from '../../../data/services';
import { AnalyticsScreen } from '../../../features/analytics/AnalyticsScreen';

export default function AdminAnalytics() {
  const { session } = useAuth();
  if (session?.role !== 'admin') return <Redirect href="/lots" />;
  return <AnalyticsScreen service={analyticsService} />;
}
