import { Text, View } from 'react-native';
import { AppButton, Tag } from '../../components/ui';
import { attentionText } from '../../data/offline/attention';
import { useTheme } from '../../theme';
import { useAttention } from './OfflineProvider';

/** «Потребують уваги» (PRD 8, FR-8.10): видачі без звʼязку, яких сервер не зарахував; запис зникає після «Зрозуміло». */
export function AttentionList() {
  const t = useTheme();
  const c = t.colors;
  const { entries, dismiss } = useAttention();
  if (entries.length === 0) return null;
  return (
    <View style={{ paddingHorizontal: t.space.lg, marginBottom: t.space.lg, gap: t.space.sm }}>
      {entries.map((e) => (
        <View key={e.id} testID="attention-entry" style={{ backgroundColor: c.card, borderRadius: t.radius.card, padding: t.space.md, gap: t.space.md }}>
          <View style={{ flexDirection: 'row' }}>
            <Tag icon="error" label="Не зараховано" tone="error" />
          </View>
          <Text style={[t.type.titleMedium, { color: c.onSurface }]}>{`${e.lot_name} × ${e.quantity}`}</Text>
          <Text style={[t.type.bodyMedium, { color: c.onSurfaceVariant }]}>{attentionText(e)}</Text>
          <AppButton variant="text" label="Зрозуміло" onPress={() => dismiss(e.id)} />
        </View>
      ))}
    </View>
  );
}
