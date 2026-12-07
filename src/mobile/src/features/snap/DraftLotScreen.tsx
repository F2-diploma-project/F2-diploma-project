import * as ImagePicker from 'expo-image-picker';
import { useEffect, useState } from 'react';
import { Image, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { ActivityIndicator, Button, TextInput } from 'react-native-paper';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Icon } from '../../components/icons/Icon';
import { Banner, ConfirmDialog, FieldHint, FilterChip, TopBar } from '../../components/ui';
import { ALLERGEN_LABEL, formatDiscount, formatPrice, formatTime, imageSource } from '../../data/format';
import { checkImage, type ImageProblem } from '../../data/recognition';
import { LotError, type AllergenCode, type LotsService, type StaffLot } from '../../data/types';
import { useTheme } from '../../theme';

const ALLERGENS = Object.keys(ALLERGEN_LABEL) as AllergenCode[];
const TIME = /^([01]\d|2[0-3]):([0-5]\d)$/;
const RANGE = /^\s*(\d{1,2}:\d{2})\s*[–—-]\s*(\d{1,2}:\d{2})\s*$/;
const DASH = ' – ';

/** Пояснення для фото з галереї (Snap & Sell радить камеру застосунку — тут камери немає). */
const PHOTO_PROBLEM_TEXT: Record<Exclude<ImageProblem, null>, string> = {
  TYPE: 'Підходять лише фото JPEG або PNG.',
  SIZE: 'Фото завелике — до 10 МБ. Виберіть інше фото.',
};

interface Form {
  name: string;
  quantity: string;
  /** Новий лот — проміжок «19:00 – 21:00»; наявний — лише «Забрати до». */
  pickup: string;
  regular: string;
  price: string;
  allergens: AllergenCode[];
}

const toMinor = (v: string) => {
  const n = Number(v.replace(',', '.').trim());
  return v.trim() && Number.isFinite(n) ? Math.round(n * 100) : null;
};
const minutes = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
};
const pad = (hhmm: string) => (hhmm.length === 4 ? `0${hhmm}` : hhmm);

/** Розбір «19:00 – 21:00» → [від, до] або null. */
const parseRange = (v: string): [string, string] | null => {
  const m = RANGE.exec(v);
  if (!m) return null;
  const [from, to] = [pad(m[1]), pad(m[2])];
  return TIME.test(from) && TIME.test(to) ? [from, to] : null;
};

const validate = (f: Form, isNew: boolean) => {
  const qty = Number(f.quantity);
  const price = toMinor(f.price);
  const regular = toMinor(f.regular);
  const range = parseRange(f.pickup);
  let pickup: string | null;
  if (isNew) pickup = !range ? 'Час у форматі 19:00 – 21:00' : minutes(range[1]) <= minutes(range[0]) ? 'Кінець раніше за початок' : null;
  else pickup = TIME.test(f.pickup) ? null : 'Час у форматі 21:00';
  return {
    name: f.name.trim() ? (f.name.trim().length > 200 ? 'Не довше 200 символів' : null) : 'Вкажіть назву лота',
    quantity: Number.isInteger(qty) && qty >= 1 ? null : 'Щонайменше 1',
    pickup,
    regular: !isNew || !f.regular.trim() ? null : regular === null || regular < 1 ? 'Вкажіть ціну, наприклад 95' : null,
    price: price === null || price < 1 ? 'Вкажіть ціну' : isNew && regular !== null && regular > 0 && price >= regular ? 'Нова ціна має бути нижчою за звичайну' : null,
  };
};

/** Однаковий відбиток форми, щоб порівнювати з початковими значеннями (порядок алергенів не важливий). */
const fingerprint = (f: Form) => JSON.stringify({ ...f, allergens: [...f.allergens].sort() });

/** Порожня чернетка для ручного додавання лота (`POST /v1/venue/lots`). */
const newLot = (): StaffLot => {
  const pickup = new Date();
  pickup.setHours(21, 0, 0, 0);
  return { id: 'new', name: '', base_price_minor: 0, regular_price_minor: null, quantity: 1, unit: 'pcs', pickup_to: pickup.toISOString(), status: 'draft', is_bundle: false, allergens: [], version: 0, photo: null };
};
const NEW_FORM: Form = { name: '', quantity: '1', pickup: `19:00${DASH}21:00`, regular: '', price: '', allergens: [] };

/** Дата сьогодні з часом HH:MM → ISO. */
const todayAt = (hhmm: string, base: string) => {
  const d = new Date(base);
  const [h, m] = hhmm.split(':').map(Number);
  d.setHours(h, m, 0, 0);
  return d.toISOString();
};

/** Плитка фото: фото страви з міткою «Чернетка» і «Змінити фото» або порожня плитка «Додати фото» (Figma «24/25 Нова чернетка»). */
function PhotoTile({ photo, status, onPick }: { photo: StaffLot['photo']; status: string; onPick?: () => void }) {
  const t = useTheme();
  const c = t.colors;
  if (!photo && onPick) {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Додати фото, виберіть із галереї телефону"
        onPress={onPick}
        style={({ pressed }) => [styles.photo, styles.empty, { borderRadius: t.radius.lg, borderColor: c.outline, gap: t.space.xs, opacity: pressed ? 0.7 : 1 }]}
      >
        <View style={[styles.circle, { backgroundColor: c.primaryContainer, borderRadius: t.radius.full, marginBottom: t.space.sm }]}>
          <Icon name="photo_library" color={c.primary} size={24} />
        </View>
        <Text style={[t.type.titleMedium, { color: c.onSurface }]}>Додати фото</Text>
        <Text style={[t.type.bodySmall, { color: c.onSurfaceVariant }]}>Виберіть із галереї телефону</Text>
      </Pressable>
    );
  }
  return (
    <View style={[styles.photo, styles.filled, { borderRadius: t.radius.lg, backgroundColor: c.surfaceVariant, padding: t.space.md }]}>
      {photo ? <Image source={imageSource(photo)} style={StyleSheet.absoluteFill} resizeMode="cover" /> : null}
      <View style={[styles.pill, { backgroundColor: c.card, borderRadius: t.radius.full }]}>
        <Icon name="edit" color={c.onSurface} size={16} />
        <Text style={[t.type.labelLarge, { color: c.onSurface }]}>{status}</Text>
      </View>
      {onPick ? (
        <Pressable accessibilityRole="button" accessibilityLabel="Змінити фото" onPress={onPick} hitSlop={6} style={[styles.change, { backgroundColor: c.card, borderRadius: t.radius.full, paddingHorizontal: t.space.lg }]}>
          <Text style={[t.type.labelLarge, { color: c.onSurface }]}>Змінити фото</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

/** Редагування й публікація чернетки лота (з фото вітрини) або нова чернетка вручну (`lotId === 'new'`). */
export function DraftLotScreen({ lotId, service, onBack, onSaved, onPublished }: {
  lotId: string;
  service: LotsService;
  onBack: () => void;
  onSaved: () => void;
  onPublished: (lotId: string) => void;
}) {
  const t = useTheme();
  const c = t.colors;
  const isNew = lotId === 'new';
  const [lot, setLot] = useState<StaffLot | null>(() => (isNew ? newLot() : null));
  const [form, setForm] = useState<Form | null>(() => (isNew ? NEW_FORM : null));
  const [initial, setInitial] = useState<string | null>(() => (isNew ? fingerprint(NEW_FORM) : null));
  const [photo, setPhoto] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [confirmExit, setConfirmExit] = useState(false);
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState<'save' | 'publish' | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    if (isNew) return;
    service.get(lotId).then((l) => {
      if (!alive) return;
      const loaded: Form = { name: l.name, quantity: String(l.quantity), pickup: formatTime(l.pickup_to), regular: '', price: String(l.base_price_minor / 100), allergens: l.allergens };
      setLot(l);
      setForm(loaded);
      setInitial(fingerprint(loaded));
    }).catch(() => alive && setError('Не вдалося відкрити лот. Спробуйте ще раз.'));
    return () => {
      alive = false;
    };
  }, [lotId, isNew, service, reloadKey]);

  if (!lot || !form) {
    return (
      <SafeAreaView style={[styles.flex, { backgroundColor: c.surface }]}>
        {isNew ? <TopBar title="Нова чернетка" onClose={onBack} /> : <TopBar title="Чернетка лота" onBack={onBack} />}
        <View style={[styles.flex, styles.center, { gap: t.space.lg }]}>
          {error ? (
            <>
              <Banner kind="error" icon="error" text={error} />
              <Button mode="contained-tonal" icon="refresh" onPress={() => { setError(null); setReloadKey((k) => k + 1); }} accessibilityLabel="Спробувати ще раз" labelStyle={t.type.labelLarge}>
                Спробувати ще раз
              </Button>
            </>
          ) : (
            <ActivityIndicator color={c.primary} />
          )}
        </View>
      </SafeAreaView>
    );
  }

  const dirty = photo !== null || (initial !== null && fingerprint(form) !== initial);
  const leave = () => (dirty ? setConfirmExit(true) : onBack());
  const errors = validate(form, isNew);
  const show = (k: keyof typeof errors) => (touched ? errors[k] : null);
  const priceMinor = toMinor(form.price) ?? 0;
  const regularMinor = isNew ? toMinor(form.regular) : lot.regular_price_minor;
  const discount = priceMinor > 0 ? formatDiscount(priceMinor, regularMinor) : null;
  const set = (patch: Partial<Form>) => setForm((f) => (f ? { ...f, ...patch } : f));
  const toggle = (a: AllergenCode) => set({ allergens: form.allergens.includes(a) ? form.allergens.filter((x) => x !== a) : [...form.allergens, a] });

  const pick = async () => {
    const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.7 });
    if (result.canceled || !result.assets?.length) return;
    const a = result.assets[0];
    const issue = checkImage({ uri: a.uri, mimeType: a.mimeType ?? null, fileSize: a.fileSize ?? null });
    if (issue) {
      setError(PHOTO_PROBLEM_TEXT[issue]);
      return;
    }
    setError(null);
    setPhoto(a.uri);
  };

  const save = async (mode: 'save' | 'publish') => {
    setTouched(true);
    setError(null);
    if (Object.values(errors).some(Boolean)) return;
    setBusy(mode);
    try {
      const common = { name: form.name.trim(), quantity: Number(form.quantity), base_price_minor: priceMinor, allergens: form.allergens };
      let updated: StaffLot;
      if (isNew) {
        const [from, to] = parseRange(form.pickup)!;
        updated = await service.create({ ...common, pickup_from: todayAt(from, lot.pickup_to), pickup_to: todayAt(to, lot.pickup_to), regular_price_minor: regularMinor && regularMinor > 0 ? regularMinor : null, photo });
      } else {
        updated = await service.update(lot.id, { version: lot.version, ...common, pickup_to: todayAt(form.pickup, lot.pickup_to) });
      }
      setLot(updated);
      if (mode === 'publish') {
        await service.publish(updated.id);
        onPublished(updated.id);
      } else {
        onSaved();
      }
    } catch (e) {
      setError(e instanceof LotError && e.code === 'VERSION_CONFLICT'
        ? 'Лот щойно змінив інший працівник. Поверніться до списку й відкрийте його знову.'
        : 'Не вдалося зберегти. Перевірте звʼязок і спробуйте ще раз.');
    } finally {
      setBusy(null);
    }
  };

  const field = (label: string, key: keyof typeof errors) => ({
    mode: 'outlined' as const,
    label,
    accessibilityLabel: label,
    theme: { roundness: t.radius.md },
    style: { backgroundColor: c.surface },
    error: Boolean(show(key)),
    right: show(key) ? <TextInput.Icon icon={() => <Icon name="error" color={c.error} size={24} />} accessibilityLabel="Помилка" /> : undefined,
  });
  const errorText = (key: keyof typeof errors) => (show(key) ? <FieldHint type="error">{show(key)}</FieldHint> : null);
  const isDraft = lot.status === 'draft';

  return (
    <SafeAreaView style={[styles.flex, { backgroundColor: c.surface }]}>
      {isNew ? <TopBar title="Нова чернетка" onClose={leave} /> : <TopBar title="Чернетка лота" onBack={leave} />}
      <ConfirmDialog visible={confirmExit} title="Вийти без збереження?" text="Зміни в цьому лоті не збережуться." confirmLabel="Вийти" cancelLabel="Лишитись" destructive onConfirm={() => { setConfirmExit(false); onBack(); }} onCancel={() => setConfirmExit(false)} />
      <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={{ paddingHorizontal: t.space.lg, paddingBottom: t.space.lg, gap: t.space.lg }} keyboardShouldPersistTaps="handled">
          <PhotoTile photo={isNew ? photo : lot.photo} status={isDraft ? 'Чернетка' : 'Опубліковано'} onPick={isNew ? pick : undefined} />
          {error ? <Banner kind="error" icon="error" text={error} /> : null}
          <View testID="draft-fields" style={{ gap: t.space.sm }}>
          <View>
            <TextInput {...field('Назва', 'name')} value={form.name} onChangeText={(name) => set({ name })} />
            {errorText('name')}
          </View>
          <View style={[styles.row, styles.top, { gap: t.space.md }]}>
            <View style={styles.flex}>
              <TextInput {...field('Кількість', 'quantity')} value={form.quantity} onChangeText={(quantity) => set({ quantity })} keyboardType="number-pad" />
              {errorText('quantity')}
            </View>
            <View style={styles.flex}>
              <TextInput {...field(isNew ? 'Час видачі' : 'Забрати до', 'pickup')} value={form.pickup} onChangeText={(pickup) => set({ pickup })} keyboardType="numbers-and-punctuation" />
              {errorText('pickup')}
            </View>
          </View>
          {isNew ? (
            <View style={[styles.row, styles.top, { gap: t.space.md }]}>
              <View style={styles.flex}>
                <TextInput {...field('Звичайна ціна, ₴', 'regular')} value={form.regular} onChangeText={(regular) => set({ regular })} keyboardType="decimal-pad" />
                {errorText('regular')}
              </View>
              <View style={styles.flex}>
                <TextInput {...field('Нова ціна, ₴', 'price')} value={form.price} onChangeText={(price) => set({ price })} keyboardType="decimal-pad" />
                {show('price') ? errorText('price') : discount ? <FieldHint type="info">{`Знижка ${discount.replace('−', '')}`}</FieldHint> : null}
              </View>
            </View>
          ) : (
            <View>
              <TextInput {...field('Нова ціна, ₴', 'price')} value={form.price} onChangeText={(price) => set({ price })} keyboardType="decimal-pad" />
              {show('price') ? (
                errorText('price')
              ) : lot.regular_price_minor ? (
                <FieldHint type="info">
                  {`Звичайна ціна ${formatPrice(lot.regular_price_minor)}${discount ? ` · знижка ${discount.replace('−', '')}` : ''}`.replace(/ /g, ' ')}
                </FieldHint>
              ) : null}
            </View>
          )}
          </View>
          <View style={{ gap: t.space.sm }}>
            <Text style={[t.type.titleSmall, { color: c.onSurface }]}>Алергени</Text>
            <View style={[styles.chips, { gap: t.space.sm }]}>
              {ALLERGENS.map((a) => (
                <FilterChip key={a} label={ALLERGEN_LABEL[a]} selected={form.allergens.includes(a)} onPress={() => toggle(a)} />
              ))}
            </View>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
      <View style={[styles.row, { padding: t.space.lg, gap: t.space.md }]}>
        <Button mode="outlined" onPress={() => save('save')} loading={busy === 'save'} disabled={Boolean(busy)} accessibilityLabel={isDraft ? 'Зберегти чернетку' : 'Зберегти'} style={[styles.flex, { borderRadius: t.radius.full }]} contentStyle={{ height: t.size.buttonHeight }} labelStyle={[t.type.labelLarge, { marginHorizontal: t.space.sm }]}>
          {isDraft ? 'Зберегти чернетку' : 'Зберегти'}
        </Button>
        {isDraft ? (
          <Button mode="contained" onPress={() => save('publish')} loading={busy === 'publish'} disabled={Boolean(busy)} accessibilityLabel="Опублікувати" style={[styles.flex, { borderRadius: t.radius.full }]} contentStyle={{ height: t.size.buttonHeight }} labelStyle={[t.type.labelLarge, { marginHorizontal: t.space.sm }]}>
            Опублікувати
          </Button>
        ) : null}
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  center: { alignItems: 'center', justifyContent: 'center', paddingHorizontal: 16 },
  row: { flexDirection: 'row', alignItems: 'center' },
  top: { alignItems: 'flex-start' },
  photo: { height: 168, overflow: 'hidden' },
  filled: { justifyContent: 'space-between', alignItems: 'flex-start' },
  empty: { borderWidth: 1, borderStyle: 'dashed', alignItems: 'center', justifyContent: 'center' },
  circle: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center' },
  pill: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingVertical: 4, paddingLeft: 8, paddingRight: 12 },
  change: { minHeight: 36, justifyContent: 'center' },
  chips: { flexDirection: 'row', flexWrap: 'wrap' },
});
