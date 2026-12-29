import { Text, View } from 'react-native';
import { useTheme } from '../../theme';

/** Порожній рядок списку: біла картка з сірим текстом, як картки списку (рішення Марії 2026-12-29). */
export function EmptyRow({ text, testID }: { text: string; testID?: string }) {
  const t = useTheme();
  const c = t.colors;
  return (
    <View testID={testID ?? 'empty-row'} style={{ backgroundColor: c.card, borderRadius: t.radius.card, padding: t.space.md }}>
      <Text style={[t.type.bodyMedium, { color: c.onSurfaceVariant }]}>{text}</Text>
    </View>
  );
}
