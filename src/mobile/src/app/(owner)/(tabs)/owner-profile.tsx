import { useAuth } from '../../../data/auth';
import { OperatorProfileScreen } from '../../../features/operator/OperatorProfileScreen';

/** «Профіль» власника мережі: хто увійшов, тема, «Вийти». */
export default function OwnerProfile() {
  const { session, signOut } = useAuth();
  return <OperatorProfileScreen login={session?.login ?? ''} roleLabel="Власник мережі" onSignOut={signOut} />;
}
