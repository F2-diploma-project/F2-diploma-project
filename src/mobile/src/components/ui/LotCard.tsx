import { Image, Pressable, StyleSheet, Text, View } from 'react-native';
import { formatDiscount, formatPrice, imageSource, isLowStock, lotSubtitle, needsPriceCheck } from '../../data/format';
import { nameBesideSurpriseTag } from '../../data/surprise';
import type { StaffLot } from '../../data/types';
import { opacity, size, space, useTheme } from '../../theme';
import { Icon } from '../icons/Icon';
import { Tag } from './Tag';

/**
 * Картка лота: фото, назва, залишок, ціна зі старою ціною й знижкою (компонент «Лот / рядок» у Figma).
 * `showSurpriseTag` — необовʼязкова мітка «Сюрприз» компонента (властивість «Сюрприз», типово вимкнена; PRD 4.15.4).
 */
export function LotCard({ lot, onPress, showSurpriseTag = false, duplicate = false }: { lot: StaffLot; onPress?: () => void; showSurpriseTag?: boolean; duplicate?: boolean }) {
  const t = useTheme();
  const c = t.colors;
  const price = formatPrice(lot.base_price_minor);
  // Сюрприз: замість старої ціни — орієнтовна вартість вмісту «~260 ₴» і знижка від неї (макет «Лоти · сюрприз»).
  const surpriseValue = lot.is_surprise && lot.estimated_value_minor ? lot.estimated_value_minor : null;
  const compareMinor = surpriseValue ?? lot.regular_price_minor;
  const old = surpriseValue ? `~${formatPrice(surpriseValue)}` : lot.regular_price_minor ? formatPrice(lot.regular_price_minor) : null;
  const discount = formatDiscount(lot.base_price_minor, compareMinor);
  const low = isLowStock(lot);
  const checkPrice = needsPriceCheck(lot);
  const subtitle = lotSubtitle(lot);
  // Мітки стану: колір + іконка + текст. «Лишився останній» — поруч із часом видачі, час не ховаємо (П15).
  const tags = [
    ...(low ? [{ id: 'low-stock', icon: 'timer' as const, label: 'Лишився останній', tone: 'error' as const }] : []),
    ...(checkPrice ? [{ id: 'check-price', icon: 'warning' as const, label: 'Перевірте ціну', tone: 'warning' as const }] : []),
    ...(duplicate ? [{ id: 'duplicate', icon: 'warning' as const, label: 'Така чернетка вже є', tone: 'warning' as const }] : []),
  ];
  const priceLabel = surpriseValue ? `${price}, орієнтовна вартість ${formatPrice(surpriseValue)}` : old ? `${price} замість ${old}` : price;
  const label = [lot.name, priceLabel, subtitle, ...tags.map((x) => x.label)].join(', ').replace(/ /g, ' ');

  return (
    <Pressable
      disabled={!onPress}
      onPress={onPress}
      accessible
      accessibilityRole={onPress ? 'button' : undefined}
      accessibilityLabel={label}
      style={({ pressed }) => [styles.card, { backgroundColor: c.card, borderRadius: t.radius.card, padding: t.space.md, gap: t.space.md, opacity: pressed ? opacity.pressed : 1 }]}
    >
      <View style={[styles.thumb, { borderRadius: t.radius.thumb, backgroundColor: c.surfaceVariant }]}>
        {lot.photo ? <Image source={imageSource(lot.photo)} style={styles.photo} /> : <Icon name="image" color={c.outline} />}
      </View>
      <View style={styles.text}>
        <Text style={[t.type.titleMedium, { color: c.onSurface }]}>{showSurpriseTag ? nameBesideSurpriseTag(lot.name) : lot.name}</Text>
        {showSurpriseTag ? <Tag testID="surprise-tag" icon="shopping_bag" label="Сюрприз" tone="info" /> : null}
        <View style={[styles.meta, { columnGap: t.space.sm, rowGap: t.space.xs }]}>
          <Text style={[t.type.bodyMedium, { color: c.onSurfaceVariant }]}>{subtitle}</Text>
          {tags.map((x) => (
            <Tag key={x.id} testID={x.id} icon={x.icon} label={x.label} tone={x.tone} />
          ))}
        </View>
      </View>
      <View style={[styles.price, { gap: t.space.xs }]}>
        <Text style={[t.type.titleLarge, { color: c.onSurface }]}>{price}</Text>
        {old && discount ? (
          <View style={[styles.row, { gap: t.space.sm - 2 }]}>
            <Text style={[t.type.bodySmall, styles.strike, { color: c.onSurfaceVariant }]}>{old}</Text>
            <View style={[styles.discount, { backgroundColor: c.primaryContainer, borderRadius: t.radius.full }]}>
              <Text style={[t.type.labelMedium, { color: c.onPrimaryContainer }]}>{discount}</Text>
            </View>
          </View>
        ) : null}
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  meta: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center' },
  card: { flexDirection: 'row', alignItems: 'center' },
  thumb: { width: size.thumbLg, height: size.thumbLg, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' },
  photo: { width: '100%', height: '100%' },
  text: { flex: 1, gap: space.xs, alignItems: 'flex-start' },
  price: { alignItems: 'flex-end' },
  row: { flexDirection: 'row', alignItems: 'center' },
  strike: { textDecorationLine: 'line-through' },
  discount: { paddingHorizontal: space.sm, paddingVertical: size.tagChipPadY },
});
