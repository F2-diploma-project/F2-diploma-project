import { useEffect, useState } from 'react';
import { ActivityIndicator, Platform, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { AppButton, EmptyState, ScreenHeader, SegmentTabs } from '../../components/ui';
import { useBottomNavInset } from '../../components/ui/BottomNav';
import type { PlatformService, PlatformVenue } from '../../data/platform';
import { useTheme } from '../../theme';
import { VenueMap, type MapVenue } from './VenueMap';
import { VenueCard } from './VenueParts';

type Load = { state: 'loading' } | { state: 'ready'; list: PlatformVenue[] } | { state: 'error' };
type View_ = 'map' | 'list';

/** Мапи у вебі немає — там лише список. */
const HAS_MAP = Platform.OS !== 'web';

/** Точка на мапі з фото закладу (фото вантажиться з ключем доступу). */
function useMapVenues(service: PlatformService, list: PlatformVenue[]): MapVenue[] {
  const [photos, setPhotos] = useState<Record<string, MapVenue['photo']>>({});
  const key = list.map((v) => `${v.id}:${v.photo_url ?? ''}`).join('|');
  useEffect(() => {
    let alive = true;
    void Promise.all(list.map(async (v) => [v.id, await service.photoSource(v).catch(() => null)] as const)).then((pairs) => {
      if (alive) setPhotos(Object.fromEntries(pairs));
    });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `key` описує все, що впливає на фото.
  }, [service, key]);
  return list.map((v) => ({ id: v.id, name: v.name, status: v.status, latitude: v.latitude, longitude: v.longitude, photo: photos[v.id] ?? null }));
}

/**
 * «Заклади» оператора (Figma «01 Заклади», «01 Заклади · мапа», «02 Заклади · порожньо»): перемикач «Мапа / Список»,
 * точка на мапі відкриває картку внизу з «Відкрити»; головна дія «Додати заклад» закріплена над навігацією.
 */
/** Вкладки «Заклади / Мережі» під шапкою (PRD 7). */
export type OperatorSection = 'venues' | 'networks';
export const OPERATOR_SECTIONS: { value: OperatorSection; label: string }[] = [
  { value: 'venues', label: 'Заклади' },
  { value: 'networks', label: 'Мережі' },
];

export function VenuesScreen({ service, onAdd, onOpen, onSection }: { service: PlatformService; onAdd: () => void; onOpen: (id: string) => void; onSection?: (section: OperatorSection) => void }) {
  const t = useTheme();
  const c = t.colors;
  const inset = useBottomNavInset();
  const [load, setLoad] = useState<Load>({ state: 'loading' });
  const [view, setView] = useState<View_>(HAS_MAP ? 'map' : 'list');
  const [selected, setSelected] = useState<string | null>(null);

  const [reloadKey, setReloadKey] = useState(0);
  useEffect(() => {
    let alive = true;
    service.listVenues().then(
      (list) => alive && setLoad({ state: 'ready', list }),
      () => alive && setLoad({ state: 'error' }),
    );
    return () => {
      alive = false;
    };
  }, [service, reloadKey]);
  const reload = () => {
    setLoad({ state: 'loading' });
    setReloadKey((k) => k + 1);
  };

  const list = load.state === 'ready' ? load.list : [];
  const mapVenues = useMapVenues(service, list);
  const chosen = list.find((v) => v.id === selected) ?? null;

  const addButton = (
    <View pointerEvents="box-none" style={[styles.footer, { bottom: inset, paddingHorizontal: t.space.lg }]}>
      <AppButton icon="add" label="Додати заклад" onPress={onAdd} />
    </View>
  );

  let body: React.ReactNode;
  if (load.state === 'loading') {
    body = (
      <View style={[styles.flex, styles.center]}>
        <ActivityIndicator accessibilityLabel="Завантажуємо" color={c.primary} />
      </View>
    );
  } else if (load.state === 'error') {
    body = (
      <View style={[styles.flex, styles.center]}>
        <EmptyState icon="cloud_off" tone="error" title="Не вдалося завантажити заклади" text="Перевірте звʼязок і спробуйте ще раз." actionLabel="Спробувати ще раз" onAction={reload} />
      </View>
    );
  } else if (load.list.length === 0) {
    body = (
      <View style={[styles.flex, styles.center, { paddingBottom: inset }]}>
        <EmptyState
          icon="storefront"
          title="Закладів ще немає"
          text="Додайте перший заклад разом із його адміністратором. Він зʼявиться тут і на мапі."
          actions={<AppButton icon="add" label="Додати заклад" onPress={onAdd} />}
        />
      </View>
    );
  } else if (view === 'map') {
    body = (
      <>
        <View style={[styles.flex, { paddingHorizontal: t.space.lg, paddingBottom: inset + t.size.buttonHeight + t.space.md }]}>
          <VenueMap style={styles.flex} venues={mapVenues} selectedId={selected} onSelect={setSelected} />
          {chosen ? (
            <View style={[styles.card, { left: t.space.lg + t.space.md, right: t.space.lg + t.space.md, bottom: inset + t.size.buttonHeight + t.space.md + t.space.md }]}>
              <VenueCard venue={chosen} service={service} action={<AppButton label="Відкрити" size="medium" onPress={() => onOpen(chosen.id)} />} />
            </View>
          ) : null}
        </View>
        {addButton}
      </>
    );
  } else {
    body = (
      <>
        <ScrollView contentContainerStyle={{ paddingHorizontal: t.space.lg, paddingBottom: inset + t.size.buttonHeight + t.space.md, gap: t.space.sm }}>
          {load.list.map((v) => (
            <VenueCard key={v.id} venue={v} service={service} onPress={() => onOpen(v.id)} />
          ))}
        </ScrollView>
        {addButton}
      </>
    );
  }

  const showTabs = HAS_MAP && load.state === 'ready' && load.list.length > 0;
  return (
    <SafeAreaView edges={['top']} style={[styles.flex, { backgroundColor: c.screen }]}>
      <ScreenHeader title="Заклади" />
      {onSection ? (
        <View style={{ paddingHorizontal: t.space.lg, paddingBottom: t.space.lg }}>
          <SegmentTabs items={OPERATOR_SECTIONS} value="venues" onChange={onSection} />
        </View>
      ) : null}
      {showTabs ? (
        <View style={{ paddingHorizontal: t.space.lg, paddingBottom: t.space.lg }}>
          <SegmentTabs
            items={[{ value: 'map', label: 'Мапа' }, { value: 'list', label: 'Список' }]}
            value={view}
            onChange={(next) => {
              setSelected(null);
              setView(next);
            }}
          />
        </View>
      ) : null}
      {body}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  center: { alignItems: 'center', justifyContent: 'center' },
  footer: { position: 'absolute', left: 0, right: 0 },
  card: { position: 'absolute' },
});
