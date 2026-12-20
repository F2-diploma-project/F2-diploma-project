import { useIsFocused, useRouter } from 'expo-router';
import { platformService } from '../../../data/services';
import { VenuesScreen } from '../../../features/operator/VenuesScreen';

export default function Venues() {
  const router = useRouter();
  // Повернення на вкладку перечитує заклади (нові, змінені, призупинені).
  const focused = useIsFocused();
  return <VenuesScreen key={focused ? 'focused' : 'blurred'} service={platformService} onAdd={() => router.push('/venue/new')} onOpen={(id) => router.push(`/venue/${id}`)} />;
}
