import { Image, Pressable, StyleSheet, Text, View } from 'react-native';
import { imageSource } from '../../data/format';
import type { PhotoSource } from '../../data/types';
import { opacity, useTheme } from '../../theme';
import { Icon } from '../icons/Icon';

/**
 * «Рядок вибору» (компонент Figma, рішення Марії 2026-12-22): картка з мініатюрою 56, назвою, ціною
 * й круглою позначкою праворуч. Обраний рядок — `primary-container`, позначка — коло `primary` з білою галочкою;
 * не обраний — коло з обведенням `outline`. Натискається весь рядок; для екранного зчитувача — checkbox зі станом.
 */
export function SelectRow({ title, trailing, photo, selected, onPress, accessibilityLabel, testID }: {
  title: string;
  /** Текст праворуч перед позначкою, напр. ціна «95 ₴». */
  trailing?: string;
  photo?: PhotoSource | null;
  selected: boolean;
  onPress: () => void;
  accessibilityLabel?: string;
  testID?: string;
}) {
  const t = useTheme();
  const c = t.colors;
  const fg = selected ? c.onPrimaryContainer : c.onSurface;
  return (
    <Pressable
      testID={testID}
      accessibilityRole="checkbox"
      accessibilityState={{ checked: selected }}
      accessibilityLabel={accessibilityLabel ?? [title, trailing].filter(Boolean).join(', ')}
      onPress={onPress}
      style={({ pressed }) => [
        styles.row,
        { backgroundColor: selected ? c.primaryContainer : c.card, borderRadius: t.radius.card, padding: t.space.md, gap: t.space.md, minHeight: t.size.touchMin, opacity: pressed ? opacity.pressed : 1 },
      ]}
    >
      <View style={[styles.thumb, { width: t.size.thumb, height: t.size.thumb, borderRadius: t.radius.thumb, backgroundColor: c.surfaceVariant }]}>
        {photo !== undefined && photo !== null ? <Image source={imageSource(photo)} style={styles.photo} /> : <Icon name="image" color={c.onSurfaceVariant} size={t.size.iconSm} />}
      </View>
      <Text style={[t.type.titleMedium, styles.flex, { color: fg }]}>{title}</Text>
      {trailing ? <Text style={[t.type.bodyMedium, { color: selected ? c.onPrimaryContainer : c.onSurfaceVariant }]}>{trailing}</Text> : null}
      <View style={[styles.hit, { width: t.size.touchMin, height: t.size.touchMin }]}>
        <View
          testID={selected ? 'select-mark-on' : 'select-mark-off'}
          style={[
            styles.mark,
            { width: t.size.icon, height: t.size.icon, borderRadius: t.radius.full },
            selected ? { backgroundColor: c.primary } : { borderWidth: 2, borderColor: c.outline },
          ]}
        >
          {selected ? <Icon name="check" color={c.onPrimary} size={t.size.iconChip} /> : null}
        </View>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center' },
  thumb: { overflow: 'hidden', alignItems: 'center', justifyContent: 'center' },
  photo: { width: '100%', height: '100%' },
  flex: { flex: 1 },
  hit: { alignItems: 'center', justifyContent: 'center' },
  mark: { alignItems: 'center', justifyContent: 'center' },
});
