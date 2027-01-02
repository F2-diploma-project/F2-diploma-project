import * as ImagePicker from 'expo-image-picker';
import { useEffect, useRef, useState } from 'react';
import { Image, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { ActivityIndicator } from 'react-native-paper';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Icon } from '../../components/icons/Icon';
import { AppButton, BottomActions, Banner, ButtonRow, ConfirmDialog, FilterChip, TextField, Toggle, TopBar } from '../../components/ui';
import { ALLERGEN_LABEL, formatDiscount, formatMoney, formatPrice, formatTime, imageSource } from '../../data/format';
import { checkImage, LOT_PHOTO_MAX_BYTES, type ImageProblem } from '../../data/recognition';
import { LotError, type AllergenCode, type LotsService, type PhotoFile, type StaffLot } from '../../data/types';
import { DELETE_FAILED_TEXT } from '../../data/menu';
import { FORBIDDEN_TEXT } from '../../data/staff';
import { opacity, size, space, useTheme } from '../../theme';

const ALLERGENS = Object.keys(ALLERGEN_LABEL) as AllergenCode[];
const TIME = /^([01]\d|2[0-3]):([0-5]\d)$/;
const RANGE = /^\s*(\d{1,2}:\d{2})\s*[–—-]\s*(\d{1,2}:\d{2})\s*$/;
export const DASH = '–';

/** Пояснення для фото з галереї (Snap & Sell радить камеру застосунку — тут камери немає). */
const PHOTO_PROBLEM_TEXT: Record<Exclude<ImageProblem, null>, string> = {
  TYPE: 'Підходять лише фото JPEG або PNG.',
  SIZE: 'Фото завелике — до 5 МБ. Виберіть інше фото.',
};
/** Сервер не прийняв фото лота (ті самі тексти, що й у фото сюрпризу). */
const SERVER_PHOTO_PROBLEM: Partial<Record<LotError['code'], string>> = {
  INVALID_IMAGE: 'Підходять лише фото JPEG, PNG або WebP.',
  IMAGE_TOO_LARGE: 'Фото завелике — до 5 МБ. Виберіть інше фото.',
};

interface Form {
  name: string;
  quantity: string;
  /** Новий лот — проміжок «19:00–21:00»; наявний — лише «Забрати до». */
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

/** Розбір «19:00–21:00» → [від, до] або null. */
export const parseRange = (v: string): [string, string] | null => {
  const m = RANGE.exec(v);
  if (!m) return null;
  const [from, to] = [pad(m[1]), pad(m[2])];
  return TIME.test(from) && TIME.test(to) ? [from, to] : null;
};

/** `regularMinor` — звичайна ціна: введена (новий лот) чи з лота (чернетка з фото) — перевірка однакова для всіх (П1). */
const validate = (f: Form, isNew: boolean, regularMinor: number | null) => {
  const qty = Number(f.quantity);
  const price = toMinor(f.price);
  const regular = isNew ? toMinor(f.regular) : regularMinor;
  const range = parseRange(f.pickup);
  let pickup: string | null;
  if (isNew) pickup = !range ? 'Час у форматі 19:00–21:00' : minutes(range[1]) <= minutes(range[0]) ? 'Кінець видачі має бути пізніше за початок.' : null;
  else pickup = TIME.test(f.pickup) ? null : 'Час у форматі 21:00';
  return {
    name: f.name.trim() ? (f.name.trim().length > 200 ? 'Не довше 200 символів' : null) : 'Вкажіть назву лота',
    quantity: Number.isInteger(qty) && qty >= 1 ? null : 'Щонайменше 1',
    pickup,
    regular: !isNew || !f.regular.trim() ? null : regular === null || regular < 1 ? 'Вкажіть ціну, наприклад 95' : null,
    price: price === null || price < 1 ? 'Вкажіть ціну' : regular !== null && regular > 0 && price >= regular ? 'Нова ціна має бути нижчою за звичайну' : null,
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
export const todayAt = (hhmm: string, base: string) => {
  const d = new Date(base);
  const [h, m] = hhmm.split(':').map(Number);
  d.setHours(h, m, 0, 0);
  return d.toISOString();
};

/**
 * Плитка фото: фото страви з міткою «Чернетка» і «Змінити фото» або порожня плитка «Додати фото» (Figma «24/25 Нова чернетка»).
 * Без `status` — без мітки (фото пакунка в майстрі сюрпризу, макет «30 Новий сюрприз · 1/2»).
 */
export function PhotoTile({ photo, status, onPick }: { photo: StaffLot['photo']; status?: string; onPick?: () => void }) {
  const t = useTheme();
  const c = t.colors;
  if (!photo && onPick) {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Додати фото, виберіть із галереї телефону"
        onPress={onPick}
        style={({ pressed }) => [styles.photo, styles.empty, { borderRadius: t.radius.lg, borderColor: c.outline, gap: t.space.xs, opacity: pressed ? opacity.pressed : 1 }]}
      >
        <View style={[styles.circle, { backgroundColor: c.primaryContainer, borderRadius: t.radius.full, marginBottom: t.space.sm }]}>
          <Icon name="photo_library" color={c.primary} />
        </View>
        <Text style={[t.type.titleMedium, { color: c.onSurface }]}>Додати фото</Text>
        <Text style={[t.type.bodyMedium, { color: c.onSurfaceVariant }]}>Виберіть із галереї телефону</Text>
      </Pressable>
    );
  }
  return (
    <View style={[styles.photo, styles.filled, { borderRadius: t.radius.lg, backgroundColor: c.surfaceVariant, padding: t.space.md }]}>
      {photo ? <Image source={imageSource(photo)} style={StyleSheet.absoluteFill} resizeMode="cover" /> : null}
      {status ? (
        <View style={[styles.pill, { backgroundColor: c.card, borderRadius: t.radius.full }]}>
          <Icon name="edit" color={c.onSurface} size={t.size.iconChip} />
          <Text style={[t.type.labelLarge, { color: c.onSurface }]}>{status}</Text>
        </View>
      ) : null}
      {onPick ? (
        <Pressable accessibilityRole="button" accessibilityLabel="Змінити фото" onPress={onPick} hitSlop={6} style={[styles.change, { backgroundColor: c.card, borderRadius: t.radius.full, paddingHorizontal: t.space.lg }]}>
          <Text style={[t.type.labelLarge, { color: c.onSurface }]}>Змінити фото</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

/**
 * Підказка «Нижче собівартості» (PRD 4.13) — лише підказка, збереження не блокує. Адміністратор бачить поріг і суму наживо,
 * касир — лише текст за збереженою ціною (`below_cost`), без собівартості.
 */
function belowCostHint(lot: StaffLot, priceMinor: number, admin: boolean): string | null {
  if (admin) {
    const floor = lot.price_floor_minor;
    return floor != null && priceMinor > 0 && priceMinor < floor ? `Нижче собівартості (${formatMoney(floor)}).` : null;
  }
  return lot.below_cost ? 'Нижче собівартості.' : null;
}

/** Редагування й публікація чернетки лота (з фото вітрини) або нова чернетка вручну (`lotId === 'new'`). */
export function DraftLotScreen({ lotId, service, admin = false, onBack, onSaved, onPublished, onDeleted }: {
  lotId: string;
  service: LotsService;
  /** Адміністратор бачить поріг «Не в збиток» із сумою. */
  admin?: boolean;
  onBack: () => void;
  /** Статус збереженого лота: опублікований повертає на «Активні», чернетка — на «Чернетки». */
  onSaved: (status: StaffLot['status']) => void;
  onPublished: (lotId: string) => void;
  /** Після видалення чернетки (кадри Figma 58, 58a); без нього кнопки видалення немає. */
  onDeleted?: () => void;
}) {
  const t = useTheme();
  const c = t.colors;
  const isNew = lotId === 'new';
  const [lot, setLot] = useState<StaffLot | null>(() => (isNew ? newLot() : null));
  // Лот, уже створений із цієї форми: повтор після невдалої публікації оновлює його, а не створює другий.
  const created = useRef<StaffLot | null>(null);
  const [form, setForm] = useState<Form | null>(() => (isNew ? NEW_FORM : null));
  const [initial, setInitial] = useState<string | null>(() => (isNew ? fingerprint(NEW_FORM) : null));
  const [photo, setPhoto] = useState<PhotoFile | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [confirmExit, setConfirmExit] = useState(false);
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState<'save' | 'publish' | 'delete' | null>(null);
  const [askDelete, setAskDelete] = useState(false);
  const [closingBusy, setClosingBusy] = useState(false);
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
              <AppButton variant="tonal" size="medium" icon="refresh" label="Спробувати ще раз" onPress={() => { setError(null); setReloadKey((k) => k + 1); }} />
            </>
          ) : (
            <ActivityIndicator accessibilityLabel="Завантажуємо" color={c.primary} />
          )}
        </View>
      </SafeAreaView>
    );
  }

  const dirty = photo !== null || (initial !== null && fingerprint(form) !== initial);
  const leave = () => (dirty ? setConfirmExit(true) : onBack());
  const errors = validate(form, isNew, lot.regular_price_minor);
  const show = (k: keyof typeof errors) => (touched ? errors[k] : null);
  const priceMinor = toMinor(form.price) ?? 0;
  const regularMinor = isNew ? toMinor(form.regular) : lot.regular_price_minor;
  const discount = priceMinor > 0 ? formatDiscount(priceMinor, regularMinor) : null;
  const belowCost = belowCostHint(lot, priceMinor, admin);
  const set = (patch: Partial<Form>) => setForm((f) => (f ? { ...f, ...patch } : f));
  const toggle = (a: AllergenCode) => set({ allergens: form.allergens.includes(a) ? form.allergens.filter((x) => x !== a) : [...form.allergens, a] });

  const pick = async () => {
    const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.7 });
    if (result.canceled || !result.assets?.length) return;
    const a = result.assets[0];
    const issue = checkImage({ uri: a.uri, mimeType: a.mimeType ?? null, fileSize: a.fileSize ?? null }, LOT_PHOTO_MAX_BYTES);
    if (issue) {
      setError(PHOTO_PROBLEM_TEXT[issue]);
      return;
    }
    setError(null);
    setPhoto({ uri: a.uri, mimeType: a.mimeType ?? 'image/jpeg' });
  };

  // «Знижка до закриття» (PRD 6): перемикач лота зберігається одразу, як «Публікувати одразу» на екрані «Каса».
  const switchClosing = async (on: boolean) => {
    setClosingBusy(true);
    setError(null);
    try {
      setLot(await service.update(lot.id, { version: lot.version, closing_discount: on }));
    } catch {
      setError('Не вдалося зберегти. Перевірте звʼязок і спробуйте ще раз.');
    } finally {
      setClosingBusy(false);
    }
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
        const pickup = { pickup_from: todayAt(from, lot.pickup_to), pickup_to: todayAt(to, lot.pickup_to) };
        const done = created.current;
        updated = done
          ? await service.update(done.id, { version: done.version, ...common, ...pickup })
          : await service.create({ ...common, ...pickup, regular_price_minor: regularMinor && regularMinor > 0 ? regularMinor : null });
        created.current = updated;
        if (photo) {
          // Фото — окремим запитом: лот уже є, тож якщо сервер фото не прийняв, людина вибере інше чи збереже без нього.
          try {
            updated = await service.uploadPhoto(updated.id, photo);
            created.current = updated;
            setPhoto(null);
          } catch (e) {
            const text = e instanceof LotError ? SERVER_PHOTO_PROBLEM[e.code] : undefined;
            if (!text) throw e;
            setLot(updated);
            setPhoto(null);
            setError(text);
            return;
          }
        }
      } else {
        updated = await service.update(lot.id, { version: lot.version, ...common, pickup_to: todayAt(form.pickup, lot.pickup_to) });
      }
      setLot(updated);
      if (mode === 'publish') {
        await service.publish(updated.id);
        onPublished(updated.id);
      } else {
        onSaved(updated.status);
      }
    } catch (e) {
      const code = e instanceof LotError ? e.code : 'NETWORK';
      setError(code === 'VERSION_CONFLICT'
        ? 'Лот щойно змінив інший працівник. Поверніться до списку й відкрийте його знову.'
        : code === 'VALIDATION'
          ? 'Не вдалося зберегти лот. Перевірте ціну, кількість і час видачі.'
          : code === 'FORBIDDEN'
            ? FORBIDDEN_TEXT
            : 'Не вдалося зберегти. Перевірте звʼязок і спробуйте ще раз.');
    } finally {
      setBusy(null);
    }
  };

  const field = (label: string, key: keyof typeof errors) => ({ label, error: show(key) });
  const isDraft = lot.status === 'draft';

  const remove = async () => {
    if (!onDeleted) return;
    setAskDelete(false);
    setError(null);
    setBusy('delete');
    try {
      await service.remove(lot.id);
      onDeleted();
    } catch (e) {
      // Лот щойно опублікував хтось інший — сервер не видаляє (LOT_NOT_DRAFT).
      setError(e instanceof LotError && e.code === 'LOT_NOT_DRAFT' ? 'Лот уже опубліковано, тому видалити його не можна. Зніміть його з продажу на екрані «Лоти».' : DELETE_FAILED_TEXT);
    } finally {
      setBusy(null);
    }
  };

  return (
    <SafeAreaView style={[styles.flex, { backgroundColor: c.surface }]}>
      {isNew ? <TopBar title="Нова чернетка" onClose={leave} /> : <TopBar title={isDraft ? 'Чернетка лота' : 'Лот'} onBack={leave} />}
      <ConfirmDialog visible={confirmExit} title="Вийти без збереження?" text="Зміни в цьому лоті не збережуться." confirmLabel="Вийти без збереження" cancelLabel="Лишитися" destructive onConfirm={() => { setConfirmExit(false); onBack(); }} onCancel={() => setConfirmExit(false)} />
      <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={{ paddingHorizontal: t.space.lg, paddingBottom: t.space.lg, gap: t.space.xl }} keyboardShouldPersistTaps="handled">
          <PhotoTile photo={isNew ? (photo?.uri ?? lot.photo) : lot.photo} status={isDraft ? 'Чернетка' : 'Опубліковано'} onPick={isNew ? pick : undefined} />
          {error ? <Banner kind="error" icon="error" text={error} /> : null}
          <View testID="draft-fields" style={{ gap: t.space.sm }}>
          <TextField {...field('Назва', 'name')} value={form.name} onChangeText={(name) => set({ name })} />
          <View style={[styles.row, styles.top, { gap: t.space.md }]}>
            <TextField {...field(isNew || isDraft ? 'Кількість' : 'Залишок', 'quantity')} containerStyle={styles.flex} value={form.quantity} onChangeText={(quantity) => set({ quantity })} keyboardType="number-pad" />
            <TextField {...field(isNew ? 'Час видачі' : 'Забрати до', 'pickup')} containerStyle={styles.flex} value={form.pickup} onChangeText={(pickup) => set({ pickup })} keyboardType="numbers-and-punctuation" />
          </View>
          {isNew ? (
            <View style={[styles.row, styles.top, { gap: t.space.md }]}>
              <TextField {...field('Звичайна ціна, ₴', 'regular')} containerStyle={styles.flex} value={form.regular} onChangeText={(regular) => set({ regular })} keyboardType="decimal-pad" />
              <TextField
                {...field('Нова ціна, ₴', 'price')}
                containerStyle={styles.flex}
                hint={discount ? `Знижка ${discount.replace('−', '')}` : null}
                value={form.price}
                onChangeText={(price) => set({ price })}
                keyboardType="decimal-pad"
              />
            </View>
          ) : (
            <TextField
              {...field(isDraft ? 'Нова ціна, ₴' : 'Ціна, ₴', 'price')}
              hint={belowCost ?? (lot.regular_price_minor ? `Звичайна ціна ${formatPrice(lot.regular_price_minor)}${discount ? ` · знижка ${discount.replace('−', '')}` : ''}`.replace(/ /g, ' ') : null)}
              value={form.price}
              onChangeText={(price) => set({ price })}
              keyboardType="decimal-pad"
            />
          )}
          </View>
          <View style={{ gap: t.space.md }}>
            <Text style={[t.type.titleSmall, { color: c.onSurface }]}>Алергени</Text>
            <View style={[styles.chips, { gap: t.space.sm }]}>
              {ALLERGENS.map((a) => (
                <FilterChip key={a} label={ALLERGEN_LABEL[a]} selected={form.allergens.includes(a)} onPress={() => toggle(a)} />
              ))}
            </View>
          </View>
          {!isNew && typeof lot.closing_discount === 'boolean' ? (
            <View style={[styles.row, { gap: t.space.md }]}>
              <View style={[styles.flex, { gap: t.space.xs }]}>
                <Text style={[t.type.titleMedium, { color: c.onSurface }]}>Знижувати до закриття</Text>
                {lot.closing_discount && lot.next_price_minor && lot.next_price_at ? (
                  <Text style={[t.type.bodyMedium, { color: c.onSurfaceVariant }]}>{`О ${formatTime(lot.next_price_at)} ціна стане ${formatPrice(lot.next_price_minor)}`}</Text>
                ) : null}
              </View>
              <Toggle value={lot.closing_discount} onValueChange={switchClosing} disabled={Boolean(busy) || closingBusy} accessibilityLabel="Знижувати до закриття" />
            </View>
          ) : null}
          {!isNew && isDraft && onDeleted ? (
            <View style={styles.start}>
              <AppButton variant="text" icon="delete" label="Видалити чернетку" disabled={Boolean(busy)} onPress={() => setAskDelete(true)} />
            </View>
          ) : null}
        </ScrollView>
      </KeyboardAvoidingView>
      <ConfirmDialog
        visible={askDelete}
        title="Видалити чернетку?"
        text={`Чернетка «${lot.name}» зникне, відновити її не вийде.`}
        icon="delete"
        confirmLabel="Видалити"
        destructive
        onConfirm={remove}
        onCancel={() => setAskDelete(false)}
      />
      <BottomActions>
        <ButtonRow>
          <AppButton variant="outlined" label={isDraft ? 'Зберегти чернетку' : 'Зберегти'} onPress={() => save('save')} loading={busy === 'save'} disabled={Boolean(busy)} />
          {isDraft ? <AppButton label="Опублікувати" onPress={() => save('publish')} loading={busy === 'publish'} disabled={Boolean(busy)} /> : null}
        </ButtonRow>
      </BottomActions>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  center: { alignItems: 'center', justifyContent: 'center', paddingHorizontal: space.lg },
  row: { flexDirection: 'row', alignItems: 'center' },
  top: { alignItems: 'flex-start' },
  photo: { height: 168, overflow: 'hidden' },
  filled: { justifyContent: 'space-between', alignItems: 'flex-start' },
  empty: { borderWidth: 1, borderStyle: 'dashed', alignItems: 'center', justifyContent: 'center' },
  circle: { width: size.touchMin, height: size.touchMin, alignItems: 'center', justifyContent: 'center' },
  pill: { flexDirection: 'row', alignItems: 'center', gap: size.tagGap, paddingVertical: space.xs, paddingLeft: space.sm, paddingRight: space.md },
  change: { minHeight: size.plate, justifyContent: 'center' },
  chips: { flexDirection: 'row', flexWrap: 'wrap' },
  start: { alignSelf: 'flex-start' },
});
