import { Redirect, useIsFocused, useRouter } from 'expo-router';
import { useAuth } from '../../../data/auth';
import { profileService, staffService } from '../../../data/services';
import { backend } from '../../../data/mockStore';
import { ProfileScreen } from '../../../features/profile/ProfileScreen';

/** «Ще» адміністратора — «Налаштування». */
export default function AdminSettings() {
  const router = useRouter();
  const { session, signOut } = useAuth();
  const focused = useIsFocused();
  if (session?.role !== 'admin') return <Redirect href="/lots" />;
  return (
    <ProfileScreen
      key={focused ? 'focused' : 'blurred'}
      variant="admin"
      login={session.login}
      service={profileService}
      posService={backend.menu}
      staffService={staffService}
      onStaff={() => router.push('/settings/staff')}
      onPos={() => router.push('/pos')}
      onImport={() => router.push('/pos')}
      onNotifications={() => router.push('/settings/notifications')}
      onHelp={() => router.push('/settings/help')}
      onSignOut={signOut}
    />
  );
}
