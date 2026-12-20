import { useEffect, useState } from 'react';
import { Image, Pressable, StyleSheet, Text, View, type ImageSourcePropType } from 'react-native';
import { Icon, type IconName } from '../../components/icons/Icon';
import { lotsLine, venueCounts, type PlatformService, type PlatformVenue, type VenueStatus } from '../../data/platform';
import { shadow, useTheme } from '../../theme';

export const STATUS_LABEL: Record<VenueStatus, string> = { active: 'Активний', suspended: 'Призупинено' };
const STATUS_ICON: Record<VenueStatus, IconName> = { active: 'check_circle', suspended: 'pause_circle' };

/** Мітка стану закладу: колір + іконка + текст; призупинений — колір уваги (`tertiary-container`). */
export function VenueStatusLabel({ status }: { status: VenueStatus }) {
  const t = useTheme();
  const c = t.colors;
  const on = status === 'active';
  const fg = on ? c.onPrimaryContainer : c.onTertiaryContainer;
  return (
    <View style={[styles.pill, { backgroundColor: on ? c.primaryContainer : c.tertiaryContainer, borderRadius: t.radius.full, gap: t.space.xs }]}>
      <Icon name={STATUS_ICON[status]} color={fg} size={14} />
      <Text style={[t.type.labelSmall, { color: fg }]}>{STATUS_LABEL[status]}</Text>
    </View>
  );
}

/** Звідки показати фото закладу (з ключем доступу); null — фото немає. */
export function useVenuePhoto(service: PlatformService, venue: Pick<PlatformVenue, 'photo_url'> | null): ImageSourcePropType | null {
  const url = venue?.photo_url ?? null;
  const [loaded, setLoaded] = useState<{ url: string; source: ImageSourcePropType | null } | null>(null);
  useEffect(() => {
    if (!url) return;
    let alive = true;
    service.photoSource({ photo_url: url }).then(
      (source) => alive && setLoaded({ url, source }),
      () => alive && setLoaded({ url, source: null }),
    );
    return () => {
      alive = false;
    };
  }, [service, url]);
  // Фото іншого закладу (чи попереднє) не показуємо, поки не завантажилось нове.
  return url && loaded?.url === url ? loaded.source : null;
}

/**
 * Фото закладу (рішення Марії, 2026-12-18): без фото — іконка закладу на `primary-container`.
 * Призупинений — жовта позначка з паузою в правому верхньому куті фото. `round` — точка на мапі.
 */
export function VenuePhoto({ source, size, round = false, suspended = false }: { source: ImageSourcePropType | null; size: number; round?: boolean; suspended?: boolean }) {
  const t = useTheme();
  const c = t.colors;
  const radius = round ? size / 2 : t.radius.thumb;
  return (
    <View aria-hidden style={{ width: size, height: size }}>
      {source ? (
        <Image source={source} style={[{ width: size, height: size, borderRadius: radius }, round && [styles.ring, { borderColor: c.card }]]} />
      ) : (
        <View style={[styles.center, { width: size, height: size, borderRadius: radius, backgroundColor: c.primaryContainer }, round && [styles.ring, { borderColor: c.card }]]}>
          <Icon name="storefront" color={c.onPrimaryContainer} size={size / 2} />
        </View>
      )}
      {suspended ? (
        <View testID="suspended-badge" style={[styles.badge, styles.center, { backgroundColor: c.tertiaryContainer, borderColor: c.card, left: size - 14 }]}>
          <Icon name="pause_circle" color={c.onTertiaryContainer} size={14} />
        </View>
      ) : null}
    </View>
  );
}

/** Картка закладу у списку (Figma «01 Заклади»): фото, назва, адреса, працівники й лоти, стан. */
export function VenueCard({ venue, service, onPress, action }: { venue: PlatformVenue; service: PlatformService; onPress?: () => void; action?: React.ReactNode }) {
  const t = useTheme();
  const c = t.colors;
  const photo = useVenuePhoto(service, venue);
  return (
    <View testID="venue-card" style={{ backgroundColor: c.card, borderRadius: t.radius.card, padding: t.space.lg, gap: t.space.md, ...(action ? shadow.soft : null) }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${venue.name}, ${STATUS_LABEL[venue.status]}`}
        onPress={onPress}
        disabled={!onPress}
        style={({ pressed }) => [styles.row, { gap: t.space.md, opacity: pressed ? 0.7 : 1 }]}
      >
        <VenuePhoto source={photo} size={t.size.thumb} suspended={venue.status === 'suspended'} />
        <View style={[styles.flex, { gap: 2 }]}>
          <Text style={[t.type.titleMedium, { color: c.onSurface }]} numberOfLines={1}>{venue.name}</Text>
          <Text style={[t.type.bodySmall, { color: c.onSurfaceVariant }]} numberOfLines={1}>{venue.address}</Text>
          <Text style={[t.type.bodySmall, { color: c.onSurfaceVariant }]} numberOfLines={1}>{action ? (venue.status === 'suspended' ? 'Лоти приховано від покупців' : lotsLine(venue.active_lot_count)) : venueCounts(venue)}</Text>
          {action ? null : (
            <View style={{ marginTop: t.space.xs }}>
              <VenueStatusLabel status={venue.status} />
            </View>
          )}
        </View>
        {action ? (
          // Мітку на картці мапи Марія поставила у верхній правий кут (2026-12-18).
          <View style={styles.top}>
            <VenueStatusLabel status={venue.status} />
          </View>
        ) : onPress ? <Icon name="chevron_right" color={c.onSurfaceVariant} /> : null}
      </Pressable>
      {action}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  row: { flexDirection: 'row', alignItems: 'center' },
  center: { alignItems: 'center', justifyContent: 'center' },
  pill: { flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', paddingVertical: 2, paddingLeft: 6, paddingRight: 8 },
  ring: { borderWidth: 3 },
  top: { alignSelf: 'flex-start' },
  badge: { position: 'absolute', top: -6, width: 20, height: 20, borderRadius: 10, borderWidth: 2 },
});
