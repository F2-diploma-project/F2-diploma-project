import { useEffect, useState } from 'react';
import { ActivityIndicator, Image, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Button, Menu, TextInput } from 'react-native-paper';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Icon } from '../../components/icons/Icon';
import { Banner, ConfirmDialog, EmptyState, FieldHint, FilterChip, TopBar } from '../../components/ui';
import { ALLERGEN_LABEL, imageSource } from '../../data/format';
import { MENU_NAME_MAX, MENU_PRICE_MAX_MINOR, type Category, type MenuItem, type MenuService, type PosStatus } from '../../data/menu';
import type { AllergenCode } from '../../data/types';
import { useTheme } from '../../theme';

const ALLERGENS = Object.keys(ALLERGEN_LABEL) as AllergenCode[];

type Load = { state: 'loading' } | { state: 'error' } | { state: 'ready'; item: MenuItem | null; categories: Category[]; pos: PosStatus };
interface Form {
  name: string;
  price: string;
  categoryId: string;
  allergens: AllergenCode[];
}

/** «95» або «95,50» → копійки; null — не число. */
function toMinor(price: string): number | null {
  const normalized = price.trim().replace(',', '.');
  if (!/^\d+(\.\d{1,2})?$/.test(normalized)) return null;
  return Math.round(Number(normalized) * 100);
}

/** Однаковий відбиток форми для порівняння з початковими значеннями (порядок алергенів не важливий). */
const fingerprint = (f: Form) => JSON.stringify({ ...f, allergens: [...f.allergens].sort() });

const fromMinor = (minor: number) => (minor % 100 ? (minor / 100).toFixed(2).replace('.', ',') : String(minor / 100));

/** «Позиція меню»: для позицій з каси змінюються лише категорія й алергени; `itemId = 'new'` — нова позиція вручну. */
export function MenuItemScreen({ itemId, service, onBack, onSaved }: { itemId: string; service: MenuService; onBack: () => void; onSaved: () => void }) {
  const t = useTheme();
  const c = t.colors;
  const isNew = itemId === 'new';
  const [load, setLoad] = useState<Load>({ state: 'loading' });
  const [form, setForm] = useState<Form>({ name: '', price: '', categoryId: '', allergens: [] });
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [initial, setInitial] = useState<string | null>(null);
  const [confirmExit, setConfirmExit] = useState(false);

  useEffect(() => {
    let alive = true;
    Promise.all([isNew ? Promise.resolve(null) : service.get(itemId), service.categories(), service.pos()]).then(
      ([item, categories, pos]) => {
        if (!alive) return;
        setLoad({ state: 'ready', item, categories, pos });
        const loaded: Form = item
          ? { name: item.name, price: fromMinor(item.base_price_minor), categoryId: item.category_id, allergens: [...item.allergens] }
          : { name: '', price: '', categoryId: categories[0]?.id ?? '', allergens: [] };
        setForm(loaded);
        setInitial(fingerprint(loaded));
      },
      () => alive && setLoad({ state: 'error' }),
    );
    return () => {
      alive = false;
    };
  }, [service, itemId, isNew, reloadKey]);

  const title = isNew ? 'Нова позиція' : 'Позиція меню';
  if (load.state !== 'ready') {
    return (
      <SafeAreaView style={[styles.flex, { backgroundColor: c.surface }]}>
        <TopBar title={title} onBack={onBack} />
        <View style={[styles.flex, styles.center]}>
          {load.state === 'loading' ? (
            <ActivityIndicator color={c.primary} size="large" />
          ) : (
            <EmptyState icon="cloud_off" title="Немає зв’язку" text="Не вдалося відкрити позицію. Перевірте інтернет і спробуйте ще раз." actionLabel="Спробувати ще раз" onAction={() => { setLoad({ state: 'loading' }); setReloadKey((k) => k + 1); }} />
          )}
        </View>
      </SafeAreaView>
    );
  }

  const { item, categories, pos } = load;
  const dirty = initial !== null && fingerprint(form) !== initial;
  const back = () => (dirty ? setConfirmExit(true) : onBack());
  const fromPos = item?.source === 'pos';
  const provider = pos.provider ?? 'касі';
  const set = (patch: Partial<Form>) => setForm((f) => ({ ...f, ...patch }));
  const toggle = (a: AllergenCode) => set({ allergens: form.allergens.includes(a) ? form.allergens.filter((x) => x !== a) : [...form.allergens, a] });
  const priceMinor = toMinor(form.price);
  const errors = {
    name: fromPos ? null : !form.name.trim() ? 'Вкажіть назву' : form.name.trim().length > MENU_NAME_MAX ? `Не довше ${MENU_NAME_MAX} символів` : null,
    price: fromPos ? null : priceMinor === null || priceMinor < 1 || priceMinor > MENU_PRICE_MAX_MINOR ? 'Вкажіть ціну, наприклад 95 або 95,50' : null,
  };
  const show = (key: keyof typeof errors) => (touched ? errors[key] : null);
  const category = categories.find((x) => x.id === form.categoryId);

  const save = async () => {
    setTouched(true);
    setError(null);
    if (errors.name || errors.price) return;
    setBusy(true);
    try {
      // Алергени — у порядку довідника, щоб збереження не залежало від порядку натискань.
      const allergens = ALLERGENS.filter((a) => form.allergens.includes(a));
      if (!item) {
        await service.create({ name: form.name.trim(), base_price_minor: priceMinor ?? 0, category_id: form.categoryId, allergens });
      } else if (fromPos) {
        await service.update(item.id, { category_id: form.categoryId, allergens });
      } else {
        await service.update(item.id, { name: form.name.trim(), base_price_minor: priceMinor ?? 0, category_id: form.categoryId, allergens });
      }
      onSaved();
    } catch {
      setError('Не вдалося зберегти. Перевірте звʼязок і спробуйте ще раз.');
    } finally {
      setBusy(false);
    }
  };

  const field = { mode: 'outlined' as const, theme: { roundness: t.radius.md }, style: { backgroundColor: c.surface } };

  return (
    <SafeAreaView style={[styles.flex, { backgroundColor: c.surface }]}>
      <TopBar title={title} onBack={back} />
      <ConfirmDialog visible={confirmExit} title="Вийти без збереження?" text="Зміни в цій позиції не збережуться." confirmLabel="Вийти" cancelLabel="Лишитись" destructive onConfirm={() => { setConfirmExit(false); onBack(); }} onCancel={() => setConfirmExit(false)} />
      <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={{ paddingHorizontal: t.space.lg, paddingBottom: t.space.lg, gap: t.space.lg }} keyboardShouldPersistTaps="handled">
          {item ? (
            <View style={[styles.photo, { borderRadius: t.radius.photo, backgroundColor: c.surfaceVariant, padding: t.space.md }]}>
              {item.photo !== null ? <Image source={imageSource(item.photo)} style={StyleSheet.absoluteFill} resizeMode="cover" /> : null}
              <View style={[styles.label, { backgroundColor: c.card, borderRadius: t.radius.full, gap: t.space.xs + 2 }]}>
                <Icon name={fromPos ? 'point_of_sale' : 'edit'} color={c.primary} size={18} />
                <Text style={[t.type.labelLarge, { color: c.onSurface }]}>{fromPos ? `з каси ${provider}` : 'додано вручну'}</Text>
              </View>
            </View>
          ) : null}
          {fromPos ? <Banner kind="info" icon="point_of_sale" text={`Назва й ціна змінюються в ${provider}. Тут — категорія й алергени.`} /> : null}
          {error ? <Banner kind="error" icon="error" text={error} /> : null}
          <View testID="menu-fields" style={{ gap: t.space.sm }}>
          <View>
            <TextInput {...field} label="Назва" accessibilityLabel="Назва" value={form.name} onChangeText={(name) => set({ name })} disabled={fromPos} error={Boolean(show('name'))} maxLength={MENU_NAME_MAX} />
            {show('name') ? <FieldHint type="error">{show('name')}</FieldHint> : null}
          </View>
          <View style={[styles.row, styles.top, { gap: t.space.md }]}>
            <View style={styles.flex}>
              <TextInput {...field} label="Ціна, ₴" accessibilityLabel="Ціна, ₴" value={form.price} onChangeText={(price) => set({ price })} disabled={fromPos} keyboardType="decimal-pad" error={Boolean(show('price'))} />
              {show('price') ? <FieldHint type="error">{show('price')}</FieldHint> : null}
            </View>
            <View style={styles.flex}>
              <Menu
                visible={menuOpen}
                onDismiss={() => setMenuOpen(false)}
                anchorPosition="bottom"
                contentStyle={{ backgroundColor: c.card }}
                anchor={
                  <Pressable accessibilityRole="button" accessibilityLabel={`Категорія: ${category?.name ?? 'не вибрано'}`} onPress={() => setMenuOpen(true)}>
                    <View pointerEvents="none">
                      <TextInput {...field} label="Категорія" value={category?.name ?? ''} editable={false} right={<TextInput.Icon icon={({ color }) => <Icon name="chevron_right" color={color} />} />} />
                    </View>
                  </Pressable>
                }
              >
                {categories.map((cat) => (
                  <Menu.Item
                    key={cat.id}
                    title={cat.name}
                    titleStyle={[t.type.bodyLarge, { color: c.onSurface }]}
                    onPress={() => {
                      set({ categoryId: cat.id });
                      setMenuOpen(false);
                    }}
                  />
                ))}
              </Menu>
            </View>
          </View>
          </View>
          <View style={{ gap: t.space.sm }}>
            <View style={{ gap: t.space.xs }}>
              <Text style={[t.type.titleSmall, { color: c.onSurface }]}>Алергени</Text>
              <Text style={[t.type.bodySmall, { color: c.onSurfaceVariant }]}>Покупець бачить їх на картці лота.</Text>
            </View>
            <View style={[styles.chips, { gap: t.space.sm }]}>
              {ALLERGENS.map((a) => (
                <FilterChip key={a} label={ALLERGEN_LABEL[a]} selected={form.allergens.includes(a)} onPress={() => toggle(a)} />
              ))}
            </View>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
      <View style={{ padding: t.space.lg }}>
        <Button mode="contained" onPress={save} loading={busy} disabled={busy} accessibilityLabel="Зберегти" style={{ borderRadius: t.radius.full }} contentStyle={{ height: t.size.buttonHeight }} labelStyle={t.type.labelLarge}>
          Зберегти
        </Button>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  center: { alignItems: 'center', justifyContent: 'center' },
  row: { flexDirection: 'row', alignItems: 'center' },
  top: { alignItems: 'flex-start' },
  photo: { height: 180, overflow: 'hidden', justifyContent: 'flex-end' },
  label: { flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', paddingVertical: 6, paddingLeft: 10, paddingRight: 12 },
  chips: { flexDirection: 'row', flexWrap: 'wrap' },
});
