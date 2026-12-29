import { useRouter } from 'expo-router';
import { operatorNetworkService } from '../../../data/services';
import { NewNetworkScreen } from '../../../features/operator/network/NewNetworkScreen';

/** «Нова мережа»: після створення — одразу її картка. */
export default function NewNetwork() {
  const router = useRouter();
  return <NewNetworkScreen service={operatorNetworkService} onClose={() => router.back()} onCreated={(id) => router.replace(`/networks/${id}`)} />;
}
