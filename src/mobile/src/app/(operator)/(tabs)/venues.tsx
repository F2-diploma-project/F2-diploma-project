import { useIsFocused, useRouter } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ScreenHeader, SegmentTabs } from '../../../components/ui';
import { operatorNetworkService, platformService } from '../../../data/services';
import { NetworksScreen } from '../../../features/operator/network/NetworksScreen';
import { OPERATOR_SECTIONS, VenuesScreen, type OperatorSection } from '../../../features/operator/VenuesScreen';
import { useTheme } from '../../../theme';

export default function Venues() {
  const router = useRouter();
  const t = useTheme();
  const [section, setSection] = useState<OperatorSection>('venues');
  // Повернення на вкладку перечитує заклади (нові, змінені, призупинені) і мережі.
  const focused = useIsFocused();
  const key = focused ? 'focused' : 'blurred';
  if (section === 'venues') {
    return <VenuesScreen key={key} service={platformService} onAdd={() => router.push('/venue/new')} onOpen={(id) => router.push(`/venue/${id}`)} onSection={setSection} />;
  }
  return (
    <SafeAreaView edges={['top']} style={{ flex: 1, backgroundColor: t.colors.screen }}>
      <ScreenHeader title="Заклади" />
      <View style={{ paddingHorizontal: t.space.lg, paddingBottom: t.space.lg }}>
        <SegmentTabs items={OPERATOR_SECTIONS} value="networks" onChange={setSection} />
      </View>
      <NetworksScreen key={key} service={operatorNetworkService} onAdd={() => router.push('/networks/new')} onOpen={(id) => router.push(`/networks/${id}`)} />
    </SafeAreaView>
  );
}
