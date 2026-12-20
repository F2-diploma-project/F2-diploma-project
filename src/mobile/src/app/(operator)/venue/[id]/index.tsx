import { useIsFocused, useLocalSearchParams, useRouter } from 'expo-router';
import { platformService } from '../../../../data/services';
import { VenueDetailScreen } from '../../../../features/operator/VenueDetailScreen';

export default function Venue() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  // Повернення зі змін (заклад, адміністратори) перечитує картку.
  const focused = useIsFocused();
  return (
    <VenueDetailScreen
      key={focused ? 'focused' : 'blurred'}
      service={platformService}
      venueId={id}
      onBack={() => router.back()}
      onEdit={() => router.push(`/venue/${id}/edit`)}
      onAddAdmin={() => router.push(`/venue/${id}/admins/new`)}
      onResetPassword={(adminId, name) => router.push({ pathname: '/venue/[id]/admins/[adminId]/password', params: { id, adminId, name } })}
    />
  );
}
