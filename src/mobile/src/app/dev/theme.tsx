import { useRouter } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ThemeShowcase } from '../../components/ThemeShowcase';
import { TopBar } from '../../components/ui';
import { useTheme } from '../../theme';

export default function ThemeScreen() {
  const router = useRouter();
  const { colors } = useTheme();
  const back = () => (router.canGoBack() ? router.back() : router.replace('/'));
  return (
    <SafeAreaView edges={['top']} style={{ flex: 1, backgroundColor: colors.screen }}>
      <TopBar title="Службова: тема" onBack={back} />
      <ThemeShowcase />
    </SafeAreaView>
  );
}
