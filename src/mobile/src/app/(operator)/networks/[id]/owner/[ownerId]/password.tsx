import { useLocalSearchParams, useRouter } from 'expo-router';
import { operatorNetworkService } from '../../../../../../data/services';
import { AdminPasswordScreen } from '../../../../../../features/operator/AdminPasswordScreen';

/** «Новий пароль» власника мережі — та сама форма, що для адміністратора закладу. */
export default function OwnerPassword() {
  const router = useRouter();
  const { id, ownerId, name } = useLocalSearchParams<{ id: string; ownerId: string; name: string }>();
  return (
    <AdminPasswordScreen
      service={{ resetAdminPassword: (networkId, userId, password) => operatorNetworkService.resetOwnerPassword(networkId, userId, password) }}
      venueId={id}
      adminId={ownerId}
      adminName={name ?? ''}
      onClose={() => router.back()}
      onDone={() => router.back()}
    />
  );
}
