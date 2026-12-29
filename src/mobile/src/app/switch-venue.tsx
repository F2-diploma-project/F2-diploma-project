import { Redirect, useRouter } from 'expo-router';
import { useAuth } from '../data/auth';
import { networkService } from '../data/services';
import { SwitchVenueScreen } from '../features/network/SwitchVenueScreen';

/** «Змінити точку» — для власника мережі з будь-якого режиму (PRD 7). */
export default function SwitchVenue() {
  const router = useRouter();
  const { session, switchVenue } = useAuth();
  if (!session?.owner) return <Redirect href="/" />;
  return (
    <SwitchVenueScreen
      service={networkService}
      currentId={session.owner.venueId}
      onSwitch={async (venue) => {
        await switchVenue(venue);
        router.dismissAll();
        router.replace(venue ? '/lots' : '/network');
      }}
      onClose={() => router.back()}
    />
  );
}
