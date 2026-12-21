import { useState } from 'react';
import { View } from 'react-native';
import { TextField } from '../../components/ui';
import { useTheme } from '../../theme';
import type { MapVenue } from './VenueMap';

export type { MapVenue } from './VenueMap';

/**
 * У вебі мапи немає (react-native-maps працює лише на телефоні): заклади видно списком, а точку вводять
 * широтою й довготою.
 */
export function VenueMap({ point, onPick }: {
  venues?: MapVenue[];
  selectedId?: string | null;
  onSelect?: (id: string) => void;
  point?: { latitude: number; longitude: number } | null;
  onPick?: (coordinate: { latitude: number; longitude: number }) => void;
  testID?: string;
  style?: object;
}) {
  const t = useTheme();
  const [lat, setLat] = useState(point ? String(point.latitude) : '');
  const [lng, setLng] = useState(point ? String(point.longitude) : '');
  if (!onPick) return null;
  const commit = (a: string, b: string) => {
    const latitude = Number(a.replace(',', '.'));
    const longitude = Number(b.replace(',', '.'));
    if (a && b && Number.isFinite(latitude) && Number.isFinite(longitude)) onPick({ latitude, longitude });
  };
  return (
    <View style={{ flexDirection: 'row', gap: t.space.sm }}>
      <TextField label="Широта" value={lat} keyboardType="decimal-pad" containerStyle={{ flex: 1 }} onChangeText={(v) => { setLat(v); commit(v, lng); }} />
      <TextField label="Довгота" value={lng} keyboardType="decimal-pad" containerStyle={{ flex: 1 }} onChangeText={(v) => { setLng(v); commit(lat, v); }} />
    </View>
  );
}
