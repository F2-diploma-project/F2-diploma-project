import { Redirect, Stack } from 'expo-router';
import { useAuth } from '../../data/auth';

/** Усі екрани персоналу доступні лише після входу і лише працівникам закладу. */
export default function StaffLayout() {
  const { session } = useAuth();
  if (!session) return <Redirect href="/login" />;
  if (session.role === 'operator') return <Redirect href="/venues" />;
  return <Stack screenOptions={{ headerShown: false }} />;
}
