import { useIsFocused, useLocalSearchParams, useRouter } from 'expo-router';
import { operatorNetworkService } from '../../../../data/services';
import { NetworkDetailScreen } from '../../../../features/operator/network/NetworkDetailScreen';

/** Картка мережі; повернення з форм перечитує її. */
export default function NetworkDetail() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const focused = useIsFocused();
  return (
    <NetworkDetailScreen
      key={focused ? 'focused' : 'blurred'}
      service={operatorNetworkService}
      networkId={id}
      onBack={() => router.back()}
      onAddVenue={() => router.push(`/networks/${id}/add-venue`)}
      onAddOwner={() => router.push(`/networks/${id}/new-owner`)}
      onOpenOwner={(owner) => router.push({ pathname: '/networks/[id]/owner/[ownerId]', params: { id, ownerId: owner.id, name: owner.display_name, login: owner.login } })}
    />
  );
}
