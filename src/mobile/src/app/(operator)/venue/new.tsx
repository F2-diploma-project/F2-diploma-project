import { useRouter } from 'expo-router';
import { platformService } from '../../../data/services';
import { NewVenueScreen } from '../../../features/operator/NewVenueScreen';

export default function NewVenue() {
  const router = useRouter();
  return <NewVenueScreen service={platformService} onClose={() => router.back()} onCreated={(id, notice) => router.replace(notice?.photoFailed ? `/venue/${id}?photo=failed` : `/venue/${id}`)} />;
}
