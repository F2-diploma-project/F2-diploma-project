import { Redirect, useIsFocused, useRouter } from 'expo-router';
import { useAuth } from '../../../data/auth';
import { profileService } from '../../../data/services';
import { ProfileScreen } from '../../../features/profile/ProfileScreen';

export default function CashierProfile() {
  const router = useRouter();
  const { session, signOut } = useAuth();
  const focused = useIsFocused();
  if (!session) return null;
  if (session.role === 'admin') return <Redirect href="/more" />;
  return (
    <ProfileScreen
      // Повернення на вкладку перечитує підсумок дня.
      key={focused ? 'focused' : 'blurred'}
      login={session.login}
      service={profileService}
      onNotifications={() => router.push('/settings/notifications')}
      onHelp={() => router.push('/settings/help')}
      onSignOut={signOut}
    />
  );
}
