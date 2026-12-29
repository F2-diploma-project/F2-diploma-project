import { Redirect, Stack } from 'expo-router';
import { useAuth } from '../../data/auth';
import { homeOf } from '../../data/home';

/** Екрани власника мережі в режимі «Усі точки» (PRD 7); у точці він працює на екранах адміністратора. */
export default function OwnerLayout() {
  const { session } = useAuth();
  if (!session) return <Redirect href="/login" />;
  if (session.role !== 'owner') return <Redirect href={homeOf(session)} />;
  return <Stack screenOptions={{ headerShown: false }} />;
}
