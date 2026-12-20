import { Redirect, Stack } from 'expo-router';
import { useAuth } from '../../data/auth';

/** Екрани оператора платформи — лише після входу й лише для ролі `operator` (сервер однаково перевіряє роль). */
export default function OperatorLayout() {
  const { session } = useAuth();
  if (!session) return <Redirect href="/login" />;
  if (session.role !== 'operator') return <Redirect href="/lots" />;
  return <Stack screenOptions={{ headerShown: false }} />;
}
