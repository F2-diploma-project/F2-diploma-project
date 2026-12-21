import { useAuth } from '../../../data/auth';
import { OperatorProfileScreen } from '../../../features/operator/OperatorProfileScreen';

export default function Account() {
  const { session, signOut } = useAuth();
  if (!session) return null;
  return <OperatorProfileScreen login={session.login} onSignOut={signOut} />;
}
