import * as ImagePicker from 'expo-image-picker';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View, type ImageSourcePropType } from 'react-native';
import { Menu } from 'react-native-paper';
import { Icon } from '../../components/icons/Icon';
import { AppButton, FieldHint, MenuOption, TextField } from '../../components/ui';
import { placeFromPoint, pointFromAddress } from '../../data/geocode';
import { TIMEZONES, timezoneLabel, type PlaceErrors } from '../../data/platform';
import { useTheme } from '../../theme';
import { VenueMap } from './VenueMap';
import { VenuePhoto } from './VenueParts';

export interface PlaceDraft {
  name: string;
  address: string;
  latitude: number | null;
  longitude: number | null;
  timezone: string;
}

export interface PickedPhoto {
  uri: string;
  mimeType: string;
}

/** Фото з галереї; null — людина передумала. */
export async function pickPhoto(): Promise<PickedPhoto | null> {
  const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.8 });
  const asset = result.canceled ? null : result.assets?.[0];
  return asset ? { uri: asset.uri, mimeType: asset.mimeType ?? 'image/jpeg' } : null;
}

/** Рядок «Фото закладу»: необовʼязкове, без фото — іконка (рішення Марії, 2026-12-18). */
export function PhotoRow({ source, onPick, hasPhoto }: { source: ImageSourcePropType | null; onPick: () => void; hasPhoto: boolean }) {
  const t = useTheme();
  const c = t.colors;
  return (
    <View style={[styles.row, { gap: t.space.md }]}>
      <VenuePhoto source={source} size={t.size.thumbLg} />
      <View style={[styles.flex, { gap: 2 }]}>
        <Text style={[t.type.titleMedium, { color: c.onSurface }]}>Фото закладу</Text>
        <Text style={[t.type.bodySmall, { color: c.onSurfaceVariant }]}>{hasPhoto ? 'Покупці бачать його в застосунку.' : 'Необовʼязково. Без фото буде іконка.'}</Text>
      </View>
      <AppButton variant="text" size="medium" label={hasPhoto ? 'Змінити фото' : 'Додати фото'} onPress={onPick} />
    </View>
  );
}

/**
 * Назва, мапа й адреса закладу (Figma «03 … 1/2 Заклад», «11 Змінити заклад»): натиск на мапу ставить точку
 * й підставляє адресу; введена адреса переносить точку. `withTimezone` — випадний список поясів (лише зі списку).
 */
export function PlaceFields({ value, onChange, errors, withTimezone = false, hint }: {
  value: PlaceDraft;
  onChange: (patch: Partial<PlaceDraft>) => void;
  errors: PlaceErrors | null;
  withTimezone?: boolean;
  hint: string;
}) {
  const t = useTheme();
  const c = t.colors;
  const [menu, setMenu] = useState(false);
  const point = value.latitude !== null && value.longitude !== null ? { latitude: value.latitude, longitude: value.longitude } : null;

  const pick = async (coordinate: { latitude: number; longitude: number }) => {
    onChange(coordinate);
    const place = await placeFromPoint(coordinate.latitude, coordinate.longitude);
    if (!place) return;
    const known = place.timezone && TIMEZONES.some((z) => z.id === place.timezone);
    onChange({ address: place.address, ...(known ? { timezone: place.timezone! } : null) });
  };

  const locate = async () => {
    if (!value.address.trim()) return;
    const found = await pointFromAddress(value.address.trim());
    if (found) onChange(found);
  };

  return (
    <View style={{ gap: t.space.sm }}>
      <TextField label="Назва закладу" background="surface" value={value.name} error={errors?.name} onChangeText={(name) => onChange({ name })} autoCapitalize="sentences" />
      <View style={{ gap: t.space.xs, marginTop: t.space.sm }}>
        <VenueMap style={styles.map} point={point} onPick={pick} />
        <FieldHint type={errors?.point ? 'error' : 'info'}>{errors?.point ?? hint}</FieldHint>
      </View>
      <TextField
        label="Адреса"
        background="surface"
        value={value.address}
        error={errors?.address}
        hint="Підставляється за точкою на мапі. Можна виправити."
        onChangeText={(address) => onChange({ address })}
        onEndEditing={locate}
      />
      {withTimezone ? (
        <Menu
          visible={menu}
          onDismiss={() => setMenu(false)}
          anchorPosition="top"
          contentStyle={{ backgroundColor: c.card }}
          anchor={
            <Pressable accessibilityRole="button" accessibilityLabel={`Часовий пояс: ${timezoneLabel(value.timezone)}`} onPress={() => setMenu(true)}>
              <View pointerEvents="none">
                <TextField label="Часовий пояс" background="surface" value={timezoneLabel(value.timezone)} editable={false} trailingIcon="arrow_drop_down" />
              </View>
            </Pressable>
          }
        >
          {TIMEZONES.map((z) => (
            <MenuOption
              key={z.id}
              title={z.city}
              selected={z.id === value.timezone}
              trailing={<Text style={[t.type.labelMedium, { color: c.onSurfaceVariant }]}>{z.offset}</Text>}
              leading={<View style={{ width: t.size.icon }}>{z.id === value.timezone ? <Icon name="check" color={c.primary} /> : null}</View>}
              onPress={() => {
                onChange({ timezone: z.id });
                setMenu(false);
              }}
            />
          ))}
        </Menu>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  row: { flexDirection: 'row', alignItems: 'center' },
  map: { height: 200 },
});
