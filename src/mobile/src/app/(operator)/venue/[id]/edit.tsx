import { useLocalSearchParams, useRouter } from 'expo-router';
import { platformService } from '../../../../data/services';
import { EditVenueScreen } from '../../../../features/operator/EditVenueScreen';

export default function EditVenue() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  return <EditVenueScreen service={platformService} venueId={id} onClose={() => router.back()} onSaved={() => router.back()} />;
}
