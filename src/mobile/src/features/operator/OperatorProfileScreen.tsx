import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import appConfig from '../../../app.json';
import { Icon } from '../../components/icons/Icon';
import { ScreenHeader, SegmentTabs } from '../../components/ui';
import { useBottomNavInset } from '../../components/ui/BottomNav';
import { useTheme, type ThemePreference } from '../../theme';
import { SettingsRow } from '../profile/SettingsRow';

const VERSION = appConfig.expo.version.split('.').slice(0, 2).join('.');

/** «Профіль» оператора платформи (і власника мережі, `roleLabel`): хто увійшов, тема, «Вийти», версія — як групи налаштувань персоналу. */
export function OperatorProfileScreen({ login, roleLabel = 'Оператор платформи', onSignOut }: { login: string; roleLabel?: string; onSignOut: () => void }) {
  const t = useTheme();
  const c = t.colors;
  const inset = useBottomNavInset();
  const card = { backgroundColor: c.card, borderRadius: t.radius.card };
  const themes: { value: ThemePreference; label: string }[] = [
    { value: 'light', label: 'Світла' },
    { value: 'dark', label: 'Темна' },
    { value: 'system', label: 'Як у системі' },
  ];
  return (
    <SafeAreaView edges={['top']} style={[styles.flex, { backgroundColor: c.screen }]}>
      <ScreenHeader title="Профіль" />
      <ScrollView contentContainerStyle={{ paddingHorizontal: t.space.lg, paddingBottom: inset, gap: t.space.md }}>
        <View style={[card, styles.row, { padding: t.space.md, gap: t.space.md }]}>
          <View style={[styles.avatar, { width: t.size.thumb, height: t.size.thumb, borderRadius: t.size.thumb / 2, backgroundColor: c.primaryContainer }]}>
            <Icon name="person" color={c.onPrimaryContainer} />
          </View>
          <View style={[styles.flex, { gap: 2 }]}>
            <Text style={[t.type.titleMedium, { color: c.onSurface }]}>{login}</Text>
            <Text style={[t.type.bodySmall, { color: c.onSurfaceVariant }]}>{roleLabel}</Text>
          </View>
        </View>
        <View style={[card, { paddingHorizontal: t.space.lg, paddingVertical: t.space.md, gap: t.space.md }]}>
          <View style={[styles.row, { gap: t.space.md }]}>
            <View style={[styles.avatar, { width: t.size.plate, height: t.size.plate, backgroundColor: c.primaryContainer, borderRadius: t.radius.plate }]}>
              <Icon name="dark_mode" color={c.primary} size={t.size.iconSm} />
            </View>
            <Text style={[t.type.bodyLarge, { color: c.onSurface }]}>Тема</Text>
          </View>
          <SegmentTabs items={themes} value={t.preference} onChange={t.setPreference} />
        </View>
        <View style={[card, { paddingVertical: t.space.xs }]}>
          <SettingsRow icon="logout" title="Вийти" tone="error" onPress={onSignOut} />
        </View>
        <Text style={[t.type.bodySmall, styles.version, { color: c.onSurfaceVariant }]}>Версія {VERSION} · F2</Text>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  row: { flexDirection: 'row', alignItems: 'center' },
  avatar: { alignItems: 'center', justifyContent: 'center' },
  version: { textAlign: 'center' },
});
