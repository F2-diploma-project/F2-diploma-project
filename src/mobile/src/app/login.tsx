import { Redirect, useRouter } from 'expo-router';
import { useAuth } from '../data/auth';
import { authService } from '../data/services';
import { LoginScreen } from '../features/auth/LoginScreen';

export default function Login() {
  const { session, signIn } = useAuth();
  const router = useRouter();
  if (session) return <Redirect href={session.role === 'operator' ? '/venues' : '/lots'} />;
  return (
    <LoginScreen
      service={authService}
      onSignedIn={(s) => {
        signIn(s);
        // Персонал починає з «Лотів» (набір вкладок залежить від ролі), оператор платформи — із «Закладів».
        router.replace(s.role === 'operator' ? '/venues' : '/lots');
      }}
    />
  );
}
