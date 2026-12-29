import { useLocalSearchParams, useRouter } from 'expo-router';
import { operatorNetworkService } from '../../../../data/services';
import { AddNetworkVenueScreen } from '../../../../features/operator/network/AddNetworkVenueScreen';

export default function AddNetworkVenue() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  return <AddNetworkVenueScreen service={operatorNetworkService} networkId={id} onClose={() => router.back()} onAdded={() => router.back()} />;
}
