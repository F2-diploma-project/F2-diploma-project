import { useRouter } from 'expo-router';
import { useAuth } from '../../../data/auth';
import { networkService } from '../../../data/services';
import { NetworkScreen } from '../../../features/network/NetworkScreen';

/** «Мережа»: зведені цифри; картка точки — перейти в точку. */
export default function Network() {
  const router = useRouter();
  const { switchVenue } = useAuth();
  return (
    <NetworkScreen
      service={networkService}
      onOpenPoint={(venue) => {
        switchVenue(venue).then(
          () => router.replace('/lots'),
          () => router.push('/switch-venue'),
        );
      }}
      onOpen={(link) => router.push(`/network/${link}`)}
    />
  );
}
