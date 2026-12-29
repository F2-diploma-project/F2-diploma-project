import { Redirect } from 'expo-router';
import { useAuth } from '../data/auth';
import { homeOf } from '../data/home';

export default function Index() {
  const { session } = useAuth();
  return <Redirect href={!session ? '/login' : homeOf(session)} />;
}
