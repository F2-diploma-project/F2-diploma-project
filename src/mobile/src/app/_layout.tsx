import { Onest_400Regular, Onest_500Medium, Onest_600SemiBold, useFonts } from '@expo-google-fonts/onest';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { AuthProvider, useAuth } from '../data/auth';
import { authService } from '../data/services';
import { ThemeProvider, useTheme } from '../theme';

function Shell() {
  const { scheme, colors } = useTheme();
  const { ready } = useAuth();
  // Поки перевіряється збережений вхід — порожній екран, щоб не блимнув екран входу.
  if (!ready) return null;
  return (
    <>
      <StatusBar style={scheme === 'dark' ? 'light' : 'dark'} />
      {/* Фон між екранами й під час переходів — наш, інакше в темній темі блимає світлий фон навігатора. */}
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.screen } }} />
    </>
  );
}

export default function RootLayout() {
  const [loaded] = useFonts({ Onest_400Regular, Onest_500Medium, Onest_600SemiBold });
  if (!loaded) return null;
  return (
    <ThemeProvider persist>
      <AuthProvider service={authService}>
        <Shell />
      </AuthProvider>
    </ThemeProvider>
  );
}
