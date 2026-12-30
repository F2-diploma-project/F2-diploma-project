import { StyleSheet, View, type ImageSourcePropType } from 'react-native';
import MapView, { Marker, type MapPressEvent, type Region } from 'react-native-maps';
import type { VenueStatus } from '../../data/platform';
import { useTheme } from '../../theme';
import { STATUS_LABEL, VenuePhoto } from './VenueParts';

export interface MapVenue {
  id: string;
  name: string;
  status: VenueStatus;
  latitude: number;
  longitude: number;
  photo: ImageSourcePropType | null;
}

/** Уся Україна — коли точок ще немає. */
const UKRAINE: Region = { latitude: 48.9, longitude: 31.2, latitudeDelta: 9, longitudeDelta: 12 };

function regionFor(points: { latitude: number; longitude: number }[]): Region {
  if (points.length === 0) return UKRAINE;
  if (points.length === 1) return { latitude: points[0]!.latitude, longitude: points[0]!.longitude, latitudeDelta: 0.02, longitudeDelta: 0.02 };
  const lats = points.map((p) => p.latitude);
  const lngs = points.map((p) => p.longitude);
  const pad = 1.4;
  return {
    latitude: (Math.min(...lats) + Math.max(...lats)) / 2,
    longitude: (Math.min(...lngs) + Math.max(...lngs)) / 2,
    latitudeDelta: Math.max((Math.max(...lats) - Math.min(...lats)) * pad, 0.05),
    longitudeDelta: Math.max((Math.max(...lngs) - Math.min(...lngs)) * pad, 0.05),
  };
}

/**
 * Мапа закладів (рішення Марії, 2026-12-18): react-native-maps — на iPhone Apple Maps без ключа; Google-ключ для
 * Android не підключаємо. Точка закладу — кругле фото з білим обведенням (вибрана — більша), призупинений — з жовтою
 * позначкою паузи. Режим вибору (`point` + `onPick`) — одна точка, яку ставить натиск на мапу.
 */
export function VenueMap({ venues = [], selectedId, onSelect, point, onPick, testID = 'venue-map', style }: {
  venues?: MapVenue[];
  selectedId?: string | null;
  onSelect?: (id: string) => void;
  point?: { latitude: number; longitude: number } | null;
  onPick?: (coordinate: { latitude: number; longitude: number }) => void;
  testID?: string;
  style?: object;
}) {
  const t = useTheme();
  const initial = regionFor(point ? [point] : venues);
  return (
    <View style={[styles.frame, { borderRadius: t.radius.card }, style]}>
      <MapView
        testID={testID}
        style={StyleSheet.absoluteFill}
        initialRegion={initial}
        onPress={onPick ? (e: MapPressEvent) => onPick(e.nativeEvent.coordinate) : undefined}
        accessibilityLabel={onPick ? 'Мапа: торкніться, щоб позначити заклад' : 'Мапа закладів'}
      >
        {venues.map((v) => (
          <Marker
            key={v.id}
            coordinate={{ latitude: v.latitude, longitude: v.longitude }}
            onPress={() => onSelect?.(v.id)}
            accessibilityLabel={`${v.name}, ${STATUS_LABEL[v.status]}`}
            // Вибрана точка більша — маркер має перемалюватись.
            tracksViewChanges
          >
            {/* Прозора рамка навколо фото: зона натискання не менша за мінімум Android (48). */}
            <View style={{ minWidth: t.size.touchMin, minHeight: t.size.touchMin, alignItems: 'center', justifyContent: 'center' }}>
              <VenuePhoto source={v.photo} size={v.id === selectedId ? 52 : 44} round suspended={v.status === 'suspended'} />
            </View>
          </Marker>
        ))}
        {point ? (
          <Marker coordinate={point} accessibilityLabel="Точка закладу">
            <VenuePhoto source={null} size={t.size.touchMin} round />
          </Marker>
        ) : null}
      </MapView>
    </View>
  );
}

const styles = StyleSheet.create({
  frame: { overflow: 'hidden' },
});
