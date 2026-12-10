import { Image, Pressable, StyleSheet, Text, View } from 'react-native';
import { Icon } from '../../components/icons/Icon';
import { formatPrice, imageSource } from '../../data/format';
import type { MenuItem } from '../../data/menu';
import { size, useTheme } from '../../theme';

export const SOURCE_LABEL: Record<MenuItem['source'], string> = { pos: 'з каси', manual: 'вручну' };

/** Мітка джерела позиції: «з каси» або «вручну» (капсула `primary-container` з іконкою). */
export function SourceLabel({ source, text }: { source: MenuItem['source']; text?: string }) {
  const t = useTheme();
  const c = t.colors;
  return (
    <View style={[styles.pill, { backgroundColor: c.primaryContainer, borderRadius: t.radius.full, gap: t.space.xs }]}>
      <Icon name={source === 'pos' ? 'point_of_sale' : 'edit'} color={c.onPrimaryContainer} size={14} />
      <Text style={[t.type.labelMedium, { color: c.onPrimaryContainer }]}>{text ?? SOURCE_LABEL[source]}</Text>
    </View>
  );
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
      accessibilityLabel={`${item.name}, ${price}, ${SOURCE_LABEL[item.source]}`.replace(/ /g, ' ')}
      style={({ pressed }) => [styles.card, { backgroundColor: c.card, borderRadius: t.radius.card, padding: t.space.md, gap: t.space.md, opacity: pressed ? 0.85 : 1 }]}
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
  pill: { flexDirection: 'row', alignItems: 'center', paddingVertical: 2, paddingLeft: 6, paddingRight: 8 },
});
