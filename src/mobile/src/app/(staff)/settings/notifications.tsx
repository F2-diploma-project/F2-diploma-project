import { useRouter } from 'expo-router';
import { useAuth } from '../../../data/auth';
import { NotificationsScreen } from '../../../features/profile/NotificationsScreen';

export default function SettingsNotifications() {
  const router = useRouter();
  const { session } = useAuth();
  return <NotificationsScreen admin={session?.role === 'admin'} onBack={() => router.back()} />;
}
