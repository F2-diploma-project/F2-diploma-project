import { useLocalSearchParams, useRouter } from 'expo-router';
import { platformService } from '../../../../../../data/services';
import { AdminPasswordScreen } from '../../../../../../features/operator/AdminPasswordScreen';

export default function AdminPassword() {
  const router = useRouter();
  const { id, adminId, name } = useLocalSearchParams<{ id: string; adminId: string; name: string }>();
  return <AdminPasswordScreen service={platformService} venueId={id} adminId={adminId} adminName={name} onClose={() => router.back()} onDone={() => router.back()} />;
}
