import { useRouter } from 'expo-router';
import { useAuth } from '../../../data/auth';
import { networkService } from '../../../data/services';
import { PointsScreen } from '../../../features/network/PointsScreen';

/** «Точки»: натиск — працювати в точці як адміністратор. */
export default function Points() {
  const router = useRouter();
  const { switchVenue } = useAuth();
  return (
    <PointsScreen
      service={networkService}
      onOpen={(venue) => {
        switchVenue(venue).then(
          () => router.replace('/lots'),
          () => router.push('/switch-venue'),
        );
      }}
    />
  );
}
