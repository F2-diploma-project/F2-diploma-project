import { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { SafeAreaView } from 'react-native-safe-area-context';
import { AppButton, Banner, FieldHint, LotCard, SelectRow, TextField, TopBar } from '../../components/ui';
import { formatMoney, formatPrice, formatTime, toMinor } from '../../data/format';
import type { MenuItem, MenuService } from '../../data/menu';
import { LOT_PHOTO_MAX_BYTES } from '../../data/recognition';
import { LotError, type LotsService, type PhotoFile, type StaffLot, type SurpriseQuote } from '../../data/types';
import { useTheme } from '../../theme';
import { DASH, parseRange, PhotoTile, todayAt } from '../snap/DraftLotScreen';
import { mayContain, validateSurprise, type SurpriseFieldErrors } from './surpriseForm';

/** Гроші в полі майстра — завжди з копійками, як у макеті: 26000 → «260,00». */
const toField = (minor: number) => `${Math.floor(minor / 100)},${(minor % 100).toString().padStart(2, '0')}`;
const DEFAULT_PICKUP = `19:00${DASH}21:00`;
const PHOTO_PROBLEM: Partial<Record<LotError['code'], string>> = {
  INVALID_IMAGE: 'Підходять лише фото JPEG, PNG або WebP.',
  IMAGE_TOO_LARGE: 'Фото завелике — до 5 МБ. Виберіть інше фото.',
};

/**
 * Фото пакунка з галереї; null — людина передумала, 'too_large' — понад межу сервера.
 * Галерея стискає фото (quality 0.7, як у лота); розмір перевіряємо тут за тією ж межею 5 МБ, що й сервер,
 * тип (JPEG, PNG, WebP) — сервер.
 */
async function pickPhoto(): Promise<PhotoFile | 'too_large' | null> {
  const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.7 });
  const asset = result.canceled ? null : result.assets[0];
  if (!asset) return null;
  if (asset.fileSize != null && asset.fileSize > LOT_PHOTO_MAX_BYTES) return 'too_large';
  return { uri: asset.uri, mimeType: asset.mimeType ?? 'image/jpeg' };
}

export interface SurpriseWizardProps {
  lots: LotsService;
  menu: MenuService;
  /** Позиції, позначені заздалегідь (Snap & Sell, Зріз 9). */
  initialMenuItemIds?: string[];
  /** Невпевнено розпізнані на фото: стоять першими, без галочки (PRD 4.13.5). */
  suggestedMenuItemIds?: string[];
  /** Зміна наявного сюрпризу (чернетки чи опублікованого); тип лота змінити не можна (PRD 4.13.4). */
  lotId?: string;
  /** Адміністратор бачить поріг «Не в збиток» і суму наживо; касир — лише текст за збереженою ціною (PRD 4.12). */
  admin?: boolean;
  onClose: () => void;
  /** Лот збережено як чернетку чи опубліковано. */
  onSaved: (lot: StaffLot, published: boolean) => void;
}

/**
 * Підказка «Нижче собівартості» (PRD 4.12, як у чернетки лота) — лише підказка, збереження не блокує. Адміністратор
 * бачить поріг пакунка й суму наживо, касир — лише текст за збереженою ціною (`below_cost`), без собівартості.
 */
function belowCostHint(floor: number | null, savedBelowCost: boolean, priceMinor: number | null, admin: boolean): string | null {
  if (admin) {
    return floor !== null && priceMinor !== null && priceMinor > 0 && priceMinor < floor ? `Нижче собівартості (${formatMoney(floor)}).` : null;
  }
  return savedBelowCost ? 'Нижче собівартості.' : null;
}

/**
 * «Новий сюрприз» — майстер із двох кроків (PRD 4.10, макети «30/31 Новий сюрприз»): 1/2 «Що в пакунку» — фото,
 * категорія, опис, позиції меню з галочками й «Може містити»; 2/2 «Ціна і видача» — вартість і ціна з підказками
 * системи, кількість, час видачі й підсумок. Назву «Сюрприз · <категорія>» складає сервер.
 */
export function SurpriseWizardScreen({ lots, menu, initialMenuItemIds = [], suggestedMenuItemIds = [], lotId, admin = false, onClose, onSaved }: SurpriseWizardProps) {
  const t = useTheme();
  const c = t.colors;
  const [step, setStep] = useState<1 | 2>(1);
  const [items, setItems] = useState<MenuItem[] | null>(null);
  const [menuProblem, setMenuProblem] = useState(false);
  const [hint, setHint] = useState('');
  const [description, setDescription] = useState('');
  const [photo, setPhoto] = useState<PhotoFile | null>(null);
  const [picked, setSelected] = useState<string[]>(initialMenuItemIds);
  const [lastQuote, setQuote] = useState<SurpriseQuote | null>(null);
  // Поки заклад не змінив поле, у ньому підказка системи; змінене поле стає ручним (PRD 4.13.7).
  const [value, setValue] = useState<string | null>(null);
  const [price, setPrice] = useState<string | null>(null);
  const [quantity, setQuantity] = useState('1');
  const [pickup, setPickup] = useState(DEFAULT_PICKUP);
  const [touched, setTouched] = useState<{ 1: boolean; 2: boolean }>({ 1: false, 2: false });
  const [busy, setBusy] = useState<'draft' | 'publish' | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  // Після помилки мережі повтор не створює другий лот: створений уже є, повторюються лише наступні кроки.
  const created = useRef<StaffLot | null>(null);
  // Зміна: лот, яким він був до правок; поки не завантажився — форма не показується.
  const [original, setOriginal] = useState<StaffLot | null>(null);
  const [loadProblem, setLoadProblem] = useState(false);
  // «Спробувати ще раз» після збою завантаження сюрпризу чи меню.
  const [attempt, setAttempt] = useState(0);
  const retry = () => {
    setLoadProblem(false);
    setMenuProblem(false);
    setAttempt((n) => n + 1);
  };

  useEffect(() => {
    if (!lotId) return;
    let cancelled = false;
    lots.get(lotId).then(
      (lot) => {
        if (cancelled) return;
        setOriginal(lot);
        setHint(lot.surprise_hint ?? '');
        setDescription(lot.description ?? '');
        setSelected(lot.menu_item_ids ?? []);
        // Значення, введені вручну, лишаються в полях; підказки системи перераховуються (PRD 4.13.7).
        if (lot.estimated_value_manual && lot.estimated_value_minor) setValue(toField(lot.estimated_value_minor));
        if (lot.price_manual) setPrice(toField(lot.base_price_minor));
        setQuantity(String(lot.quantity));
        if (lot.pickup_from) setPickup(`${formatTime(lot.pickup_from)}${DASH}${formatTime(lot.pickup_to)}`);
      },
      () => !cancelled && setLoadProblem(true),
    );
    return () => {
      cancelled = true;
    };
  }, [lots, lotId, attempt]);

  useEffect(() => {
    let cancelled = false;
    menu.list().then(
      (list) => !cancelled && setItems(list),
      () => !cancelled && setMenuProblem(true),
    );
    return () => {
      cancelled = true;
    };
  }, [menu, attempt]);

  // Позиція, видалена з меню, зникає з вибору під час наступного редагування (PRD 4.13.3).
  const selectedKey = (items ? picked.filter((id) => items.some((item) => item.id === id)) : picked).join(',');
  const selected = useMemo(() => (selectedKey ? selectedKey.split(',') : []), [selectedKey]);

  useEffect(() => {
    if (selected.length === 0) return;
    let cancelled = false;
    lots.quoteSurprise(selected).then(
      (q) => !cancelled && setQuote(q),
      () => !cancelled && setQuote(null),
    );
    return () => {
      cancelled = true;
    };
  }, [lots, selected]);

  // Без позначених позицій підказки немає (стара відповідь не показується).
  const quote = selected.length > 0 ? lastQuote : null;
  const suggestedValue = quote ? toField(quote.estimated_value_minor) : '';
  const suggestedPrice = quote?.suggested_price_minor ? toField(quote.suggested_price_minor) : '';
  const fields = { hint, menuItemIds: selected, value: value ?? suggestedValue, price: price ?? suggestedPrice, quantity };
  const priceHint = belowCostHint(quote?.price_floor_minor ?? null, original?.below_cost === true, toMinor(fields.price), admin);
  const check = validateSurprise(fields);
  const errors: SurpriseFieldErrors = check.ok ? {} : check.errors;
  const range = parseRange(pickup);
  const pickupError = !range ? 'Вкажіть час у форматі 19:00–21:00.' : range[1] <= range[0] ? 'Кінець видачі має бути пізніше за початок.' : null;
  const stepOneErrors = { hint: errors.hint, menuItemIds: errors.menuItemIds };

  const toggle = (id: string) => setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));
  const next = () => {
    setTouched((s) => ({ ...s, 1: true }));
    if (stepOneErrors.hint || stepOneErrors.menuItemIds) return;
    setStep(2);
  };

  const preview: StaffLot | null = useMemo(() => {
    if (!check.ok || !range) return null;
    return {
      id: 'preview', name: `Сюрприз · ${hint.trim()}`, base_price_minor: check.input.base_price_minor, regular_price_minor: null,
      quantity: check.input.quantity, unit: 'pcs', pickup_to: todayAt(range[1], new Date().toISOString()), status: 'draft',
      is_bundle: false, is_surprise: true, estimated_value_minor: check.input.estimated_value_minor, allergens: quote?.allergens ?? [],
      version: 0, photo: photo?.uri ?? null,
    };
  }, [check, range, hint, quote, photo]);

  const save = async (publish: boolean) => {
    setTouched({ 1: true, 2: true });
    setProblem(null);
    if (!check.ok || !range || pickupError) return;
    setBusy(publish ? 'publish' : 'draft');
    try {
      // Уже збережений лот (повтор після помилки) чи відкритий для правки: надсилаємо лише змінене відносно нього.
      const prev = created.current ?? original;
      let lot: StaffLot | null = null;
      if (prev) {
        // Лише змінене: позиції меню, видалені з меню, у списку вже не показані (TC-13.8).
        const same = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x) => b.includes(x));
        const base = prev.pickup_from ?? prev.pickup_to;
        lot = await lots.updateSurprise(prev.id, {
          version: prev.version,
          ...(check.input.surprise_hint !== prev.surprise_hint ? { surprise_hint: check.input.surprise_hint } : {}),
          ...(description.trim() !== (prev.description ?? '') ? { description: description.trim() || null } : {}),
          ...(same(check.input.menu_item_ids, prev.menu_item_ids ?? []) ? {} : { menu_item_ids: check.input.menu_item_ids }),
          ...(value !== null && value !== suggestedValue && check.input.estimated_value_minor !== prev.estimated_value_minor ? { estimated_value_minor: check.input.estimated_value_minor } : {}),
          ...(price !== null && price !== suggestedPrice && check.input.base_price_minor !== prev.base_price_minor ? { base_price_minor: check.input.base_price_minor } : {}),
          ...(check.input.quantity !== prev.quantity ? { quantity: check.input.quantity } : {}),
          pickup_from: todayAt(range[0], base),
          pickup_to: todayAt(range[1], base),
        });
        created.current = lot;
      }
      if (!lot) {
        const base = new Date().toISOString();
        lot = await lots.createSurprise({
          surprise_hint: check.input.surprise_hint,
          ...(description.trim() ? { description: description.trim() } : {}),
          menu_item_ids: check.input.menu_item_ids,
          // Лише змінене закладом іде на сервер як ручне; інакше сервер сам підкаже (як у майстрі).
          ...(value !== null && value !== suggestedValue ? { estimated_value_minor: check.input.estimated_value_minor } : {}),
          ...(price !== null && price !== suggestedPrice ? { base_price_minor: check.input.base_price_minor } : {}),
          quantity: check.input.quantity,
          pickup_from: todayAt(range[0], base),
          pickup_to: todayAt(range[1], base),
        });
        created.current = lot;
      }
      if (photo) {
        try {
          lot = await lots.uploadPhoto(lot.id, photo);
          created.current = lot;
        } catch (e) {
          const text = e instanceof LotError ? PHOTO_PROBLEM[e.code] : undefined;
          if (text) {
            // Лот уже є: фото можна замінити пізніше; заклад бачить, чому фото не взялося.
            setPhoto(null);
            setProblem(text);
            return;
          }
          throw e;
        }
      }
      if (publish && lot.status === 'draft') {
        lot = await lots.publish(lot.id);
        created.current = lot;
      }
      onSaved(lot, publish);
    } catch {
      setProblem('Не вдалося зберегти. Перевірте звʼязок і спробуйте ще раз.');
    } finally {
      setBusy(null);
    }
  };

  const withoutAllergens = (quote?.menu_items_without_allergens.length ?? 0) > 0;
  const section = (text: string) => <Text style={[t.type.titleSmall, { color: c.onSurface }]}>{text}</Text>;

  return (
    <SafeAreaView style={[styles.flex, { backgroundColor: c.screen }]}>
      <TopBar title={`${lotId ? 'Змінити сюрприз' : 'Новий сюрприз'} · ${step}/2`} onBack={step === 2 ? () => setStep(1) : undefined} onClose={onClose} />
      <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={{ paddingHorizontal: t.space.lg, paddingBottom: t.space.lg, gap: t.space.lg }} keyboardShouldPersistTaps="handled">
          {loadProblem ? <Banner kind="error" icon="cloud_off" text="Не вдалося відкрити сюрприз. Перевірте звʼязок і спробуйте ще раз." /> : null}
          {loadProblem ? <AppButton variant="tonal" size="medium" icon="refresh" label="Спробувати ще раз" onPress={retry} /> : null}
          {lotId && !original && !loadProblem ? <ActivityIndicator color={c.primary} accessibilityLabel="Завантаження сюрпризу" /> : null}
          {problem ? <Banner kind="error" icon="error" text={problem} /> : null}
          {lotId && !original ? null : step === 1 ? (
            <>
              <Text style={[t.type.bodyMedium, { color: c.onSurfaceVariant }]}>Покупець бачить категорію, фото й орієнтовну вартість, але не знає точного складу пакунка.</Text>
              <PhotoTile photo={photo?.uri ?? original?.photo ?? null} onPick={() => void pickPhoto().then((p) => { if (p === 'too_large') setProblem(PHOTO_PROBLEM.IMAGE_TOO_LARGE ?? null); else if (p) { setProblem(null); setPhoto(p); } })} />
              <View style={{ gap: t.space.sm }}>
                <TextField
                  label="Категорія"
                  background="screen"
                  value={hint}
                  onChangeText={setHint}
                  error={touched[1] ? stepOneErrors.hint : null}
                  hint={hint.trim() ? `Назва лота: «Сюрприз · ${hint.trim()}»` : undefined}
                />
                <TextField label="Опис (необовʼязково)" background="screen" value={description} onChangeText={setDescription} />
              </View>
              <View style={{ gap: t.space.sm }}>
                {section('Що може потрапити в пакунок')}
                {items === null && !menuProblem ? <ActivityIndicator color={c.primary} accessibilityLabel="Завантаження меню" /> : null}
                {menuProblem ? <Banner kind="error" icon="cloud_off" text="Не вдалося завантажити меню. Перевірте звʼязок і спробуйте ще раз." /> : null}
                {menuProblem && !loadProblem ? <AppButton variant="tonal" size="medium" icon="refresh" label="Спробувати ще раз" onPress={retry} /> : null}
                {items && [...items].sort((a, b) => Number(suggestedMenuItemIds.includes(b.id)) - Number(suggestedMenuItemIds.includes(a.id))).map((item) => {
                  const checked = selected.includes(item.id);
                  return (
                    <SelectRow
                      key={item.id}
                      title={item.name}
                      trailing={formatPrice(item.base_price_minor)}
                      photo={item.photo}
                      selected={checked}
                      onPress={() => toggle(item.id)}
                    />
                  );
                })}
                <FieldHint type="error">{touched[1] ? stepOneErrors.menuItemIds : null}</FieldHint>
              </View>
              {quote && quote.allergens.length > 0 ? (
                <View style={{ gap: t.space.xs }}>
                  {section('Може містити')}
                  <Text style={[t.type.bodyMedium, { color: c.onSurfaceVariant }]}>{mayContain(quote.allergens).join(', ')}</Text>
                </View>
              ) : null}
              {withoutAllergens ? <Banner kind="warn" icon="warning" text="У деяких позицій не вказано алергени. Покупець побачить лише відомі." /> : null}
            </>
          ) : (
            <>
              <View style={{ gap: t.space.sm }}>
                <TextField
                  label="Орієнтовна вартість"
                  background="screen"
                  value={fields.value}
                  onChangeText={setValue}
                  keyboardType="decimal-pad"
                  error={touched[2] ? errors.value : null}
                  hint="Сума цін позначених позицій. Можна змінити."
                />
                <TextField
                  label="Ціна пакунка"
                  background="screen"
                  value={fields.price}
                  onChangeText={setPrice}
                  keyboardType="decimal-pad"
                  error={touched[2] ? errors.price : null}
                  hint={priceHint ?? `Вартість мінус знижка закладу ${quote?.discount_percent ?? 50} %, округлено до гривні.`}
                />
                <View style={[styles.row, { gap: t.space.md, alignItems: 'flex-start' }]}>
                  <TextField label="Кількість пакунків" background="screen" containerStyle={styles.flex} value={quantity} onChangeText={setQuantity} keyboardType="number-pad" error={touched[2] ? errors.quantity : null} />
                  <TextField label="Час видачі" background="screen" containerStyle={styles.flex} value={pickup} onChangeText={setPickup} keyboardType="numbers-and-punctuation" error={touched[2] ? pickupError : null} />
                </View>
              </View>
              {preview ? (
                <View style={{ gap: t.space.sm }}>
                  {section('Підсумок')}
                  <LotCard lot={preview} showSurpriseTag />
                </View>
              ) : null}
            </>
          )}
        </ScrollView>
      </KeyboardAvoidingView>
      <View style={[styles.row, { padding: t.space.lg, gap: t.space.md }]}>
        {step === 1 ? (
          <View style={styles.flex}>
            <AppButton label="Далі" onPress={next} />
          </View>
        ) : (
          <>
            <View style={styles.flex}>
              <AppButton variant="outlined" label="Зберегти чернетку" onPress={() => void save(false)} loading={busy === 'draft'} disabled={busy !== null} />
            </View>
            <View style={styles.flex}>
              <AppButton label={original && original.status !== 'draft' ? 'Зберегти' : 'Опублікувати'} onPress={() => void save(true)} loading={busy === 'publish'} disabled={busy !== null} />
            </View>
          </>
        )}
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  row: { flexDirection: 'row', alignItems: 'center' },
});
