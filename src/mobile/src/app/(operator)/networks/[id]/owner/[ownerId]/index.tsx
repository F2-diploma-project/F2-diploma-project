import { useLocalSearchParams, useRouter } from 'expo-router';
import { operatorNetworkService } from '../../../../../../data/services';
import { NetworkOwnerScreen } from '../../../../../../features/operator/network/NetworkOwnerScreen';

export default function NetworkOwner() {
  const router = useRouter();
  const { id, ownerId, name, login } = useLocalSearchParams<{ id: string; ownerId: string; name: string; login: string }>();
  return (
    <NetworkOwnerScreen
      service={operatorNetworkService}
      networkId={id}
      owner={{ id: ownerId, name: name ?? '', login: login ?? '' }}
      onBack={() => router.back()}
      onResetPassword={() => router.push({ pathname: '/networks/[id]/owner/[ownerId]/password', params: { id, ownerId, name } })}
      onDeactivated={() => router.back()}
    />
  );
}
