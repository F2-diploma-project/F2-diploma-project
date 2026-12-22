import { Image, Pressable, StyleSheet, Text, View } from 'react-native';
import { Icon } from '../../components/icons/Icon';
import { Tag } from '../../components/ui/Tag';
import { formatPrice, imageSource } from '../../data/format';
import type { MenuItem } from '../../data/menu';
import { opacity, size, useTheme } from '../../theme';

export const SOURCE_LABEL: Record<MenuItem['source'], string> = { pos: 'З каси', manual: 'Вручну' };

/**
 * Мітка джерела позиції: «З каси» або «Вручну» (з великої літери, як інші мітки) — компонент «Мітка». Для «з каси» — іконка cached
 * (рішення Марії 2026-12-22: оптично рівна олівцю «вручну»; point_of_sale на 14 px зливається).
 */
export function SourceLabel({ source, text }: { source: MenuItem['source']; text?: string }) {
  return <Tag testID={`source-label-${source}`} icon={source === 'pos' ? 'cached' : 'edit'} label={text ?? SOURCE_LABEL[source]} tone="info" />;
}

/** Рядок меню (компонент «Позиція меню / рядок» у Figma): фото, назва, мітка джерела, ціна й шеврон. */
export function MenuItemCard({ item, onPress }: { item: MenuItem; onPress: () => void }) {
  const t = useTheme();
  const c = t.colors;
  const price = formatPrice(item.base_price_minor);
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${item.name}, ${price}, ${SOURCE_LABEL[item.source].toLowerCase()}`.replace(/ /g, ' ')}
      style={({ pressed }) => [styles.card, { backgroundColor: c.card, borderRadius: t.radius.card, padding: t.space.md, gap: t.space.md, opacity: pressed ? opacity.pressed : 1 }]}
    >
      <View style={[styles.thumb, { borderRadius: t.radius.thumb, backgroundColor: c.surfaceVariant }]}>
        {item.photo !== null ? <Image source={imageSource(item.photo)} style={styles.photo} /> : <Icon name="image" color={c.outline} />}
      </View>
      <View style={[styles.text, { gap: t.space.xs }]}>
        <Text style={[t.type.titleMedium, { color: c.onSurface }]} numberOfLines={2}>{item.name}</Text>
        <SourceLabel source={item.source} />
      </View>
      <Text style={[t.type.titleMedium, { color: c.onSurface }]}>{price}</Text>
      <Icon name="chevron_right" color={c.onSurfaceVariant} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: { flexDirection: 'row', alignItems: 'center' },
  thumb: { width: size.thumb, height: size.thumb, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' },
  photo: { width: '100%', height: '100%' },
  text: { flex: 1, alignItems: 'flex-start' },
});
