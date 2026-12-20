import { useRouter } from 'expo-router';
import { useAuth } from '../../../data/auth';
import { ordersService } from '../../../data/services';
import { NotificationsScreen } from '../../../features/profile/NotificationsScreen';

export default function SettingsNotifications() {
  const router = useRouter();
  const { session } = useAuth();
  // Лише заглушка в режимі розробки: нове замовлення з'явиться на наступному опитуванні (до 15 с).
  const simulate = __DEV__ && ordersService.simulateNew ? () => void ordersService.simulateNew?.() : undefined;
  return <NotificationsScreen admin={session?.role === 'admin'} onBack={() => router.back()} onSimulateOrder={simulate} />;
}
