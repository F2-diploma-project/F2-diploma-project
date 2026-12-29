import { Redirect, useRouter } from 'expo-router';
import { useAuth } from '../data/auth';
import { homeOf } from '../data/home';
import { authService } from '../data/services';
import { LoginScreen } from '../features/auth/LoginScreen';

export default function Login() {
  const { session, signIn } = useAuth();
  const router = useRouter();
  if (session) return <Redirect href={homeOf(session)} />;
  return (
    <LoginScreen
      service={authService}
      onSignedIn={(s) => {
        signIn(s);
        // Персонал починає з «Лотів» (набір вкладок залежить від ролі), оператор платформи — із «Закладів», власник мережі — з «Мережі».
        router.replace(homeOf(s));
      }}
    />
  );
}
