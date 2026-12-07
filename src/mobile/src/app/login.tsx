import { Redirect, useRouter } from 'expo-router';
import { useAuth } from '../data/auth';
import { authService } from '../data/services';
import { LoginScreen } from '../features/auth/LoginScreen';

export default function Login() {
  const { session, signIn } = useAuth();
  const router = useRouter();
  if (session) return <Redirect href="/lots" />;
  return (
    <LoginScreen
      service={authService}
      onSignedIn={(s) => {
        signIn(s);
        // Обидві ролі починають з «Лотів»; набір вкладок залежить від ролі.
        router.replace('/lots');
      }}
    />
  );
}
