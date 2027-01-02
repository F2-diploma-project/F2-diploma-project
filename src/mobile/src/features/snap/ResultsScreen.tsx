import { useCallback, useEffect, useRef, useState } from 'react';
import { Image, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { ActivityIndicator } from 'react-native-paper';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Icon, type IconName } from '../../components/icons/Icon';
import { AppButton, BottomActions, ButtonRow, Banner, ConfirmDialog, LotCard, SegmentTabs, Tag, TextField, TopBar, type SegmentItem } from '../../components/ui';
import { formatDiscount, formatPrice, imageSource, plural, toMinor } from '../../data/format';
import { cropLayout, reviewReason, type BundleSuggestion, type PhotoBox, type RecognitionItem, type RecognitionService } from '../../data/recognition';
import type { MenuService } from '../../data/menu';
import type { LotsService, StaffLot, SurpriseQuote } from '../../data/types';
import { surprisePrefill } from '../lots/surprisePrefill';
import { radius, size, space, useTheme } from '../../theme';

const BUNDLE_PHOTOS = [require('../../../assets/photos/croissant_b.jpg'), require('../../../assets/photos/coffee.jpg')];

/** Фрагмент фото вітрини, де знайдено позицію (`item.box`); без рамки — фото цілком. */
function PhotoCrop({ photo, box, size }: { photo: string | number; box: PhotoBox | null | undefined; size: number }) {
  const t = useTheme();
  const [dims, setDims] = useState<{ w: number; h: number }>(() => {
    if (typeof photo === 'number') {
      const a = Image.resolveAssetSource(photo);
      return { w: a?.width ?? 0, h: a?.height ?? 0 };
    }
    return { w: 0, h: 0 };
  });
  useEffect(() => {
    if (typeof photo !== 'string') return;
    let alive = true;
    // Колбеки, а не обіцянка: у вебі `getSize` обіцянки не повертає.
    Image.getSize(photo, (width, height) => alive && setDims({ w: width, h: height }), () => undefined);
    return () => {
      alive = false;
    };
  }, [photo]);
  const l = box ? cropLayout(box, dims.w, dims.h, size) : { width: size, height: size, left: 0, top: 0 };
  return (
    <View testID="review-photo" aria-hidden style={{ width: size, height: size, borderRadius: t.radius.thumb, overflow: 'hidden', backgroundColor: t.colors.surfaceVariant }}>
      <Image source={imageSource(photo)} style={{ position: 'absolute', width: l.width, height: l.height, left: l.left, top: l.top }} resizeMode={box && dims.w ? 'stretch' : 'cover'} />
    </View>
  );
}

// Текст помилки збереження — чекає погодження Марії (2026-12-11).
type ResultsTab = 'dishes' | 'bundle' | 'surprise';

const SAVE_ERROR = 'Не вдалося зберегти. Перевірте звʼязок і спробуйте ще раз.';

/** Позиція на перевірку: мітка «Не впевнені · N %» чи «Немає в меню» (`reviewReason`), фрагмент фото, поля назви й кількості, «Додати до чернеток» / «Це не те». */
function ReviewCard({ item, photo, onDecide }: { item: RecognitionItem; photo: string | number | null; onDecide: (decision: 'accept' | 'reject', fix: { name: string; quantity: number; base_price_minor?: number }) => Promise<void> }) {
  const t = useTheme();
  const c = t.colors;
  const [name, setName] = useState(item.name);
  const [qty, setQty] = useState(String(item.quantity));
  const [price, setPrice] = useState('');
  const [busy, setBusy] = useState(false);
  const [tried, setTried] = useState(false);
  const quantity = Number.parseInt(qty, 10);
  // Ціну питаємо лише для позиції поза меню (menu_item_id === null): у позиції з меню вона вже відома.
  const needsPrice = item.menu_item_id === null;
  const reason = reviewReason(item);
  const priceMinor = toMinor(price);
  const priceValid = !needsPrice || (priceMinor !== null && priceMinor >= 1);
  // Підказку показуємо лише після введення: на порожньому полі на старті її немає (рішення Марії, 2026-12-11).
  // Кнопка не сіра: натиснули без ціни — пояснюємо під полем, як у «Новий касир» (П2, П10 експертної оцінки).
  const priceError = !needsPrice || priceValid ? undefined : price.trim() !== '' ? 'Вкажіть ціну, наприклад 45 або 47,50' : tried ? 'Вкажіть ціну' : undefined;
  const valid = name.trim().length > 0 && Number.isInteger(quantity) && quantity >= 1 && priceValid;
  const decide = async (d: 'accept' | 'reject') => {
    if (d === 'accept' && !valid) {
      setTried(true);
      return;
    }
    setBusy(true);
    try {
      await onDecide(d, needsPrice ? { name: name.trim(), quantity, base_price_minor: priceMinor as number } : { name: name.trim(), quantity });
    } finally {
      setBusy(false);
    }
  };
  return (
    <View testID="review-card" style={[styles.box, { backgroundColor: c.card, borderRadius: t.radius.card, padding: t.space.md, gap: t.space.md }]}>
      <View style={[styles.row, { gap: t.space.md }]}>
        {photo !== null ? <PhotoCrop photo={photo} box={item.box} size={t.size.thumb} /> : null}
        <View style={[styles.flex, { gap: t.space.xs }]}>
          <View style={styles.start}>
            <Tag tone="warning" icon={reason.icon} label={reason.label} />
          </View>
          <Text style={[t.type.bodyMedium, { color: c.onSurfaceVariant }]}>{reason.hint}</Text>
        </View>
      </View>
      {/* Поля однакової ширини — на всю ширину картки (рішення Марії, 2026-12-10). */}
      <View style={{ gap: t.space.sm }}>
        <TextField testID="review-name" label="Назва" value={name} onChangeText={setName} />
        <TextField testID="review-quantity" label="Кількість" value={qty} onChangeText={setQty} keyboardType="number-pad" />
        {needsPrice ? <TextField testID="review-price" label="Ціна, ₴" value={price} onChangeText={setPrice} keyboardType="decimal-pad" error={priceError} /> : null}
      </View>
      <View style={{ gap: t.space.xs }}>
        <AppButton size="medium" icon="add" label="Додати до чернеток" loading={busy} disabled={busy} onPress={() => decide('accept')} />
        <AppButton variant="text" size="medium" label="Це не те" disabled={busy} onPress={() => decide('reject')} />
      </View>
    </View>
  );
}

/**
 * Пропозиція на кольоровій картці (макети 33b, 33c): біла мітка, хрестик, фото з нахлестом, назва,
 * склад, ціна зі «старою» ціною й знижкою, одна широка дія. Однаково для набору й сюрпризу.
 */
function SuggestionCard({ label, icon, title, subtitle, photos, price, compare, action, busy, onAction, onDismiss }: {
  label: string;
  icon: IconName;
  title: string;
  subtitle: string;
  photos: readonly NonNullable<StaffLot['photo']>[];
  price: number | null;
  /** Стара ціна набору або орієнтовна вартість сюрпризу «~260 ₴». */
  compare: { minor: number; approx?: boolean } | null;
  action: string;
  busy: boolean;
  onAction: () => void;
  onDismiss: () => void;
}) {
  const t = useTheme();
  const c = t.colors;
  return (
    <View style={[styles.box, { backgroundColor: c.secondaryContainer, borderRadius: t.radius.card, paddingHorizontal: t.space.md, paddingBottom: t.space.md, paddingTop: t.space.sm, gap: t.space.md }]}>
      <View style={[styles.row, styles.between]}>
        <View style={[styles.tag, { backgroundColor: c.iconPlate, borderRadius: t.radius.full }]}>
          <Icon name={icon} color={c.primary} size={t.size.iconChip} />
          <Text style={[t.type.labelMedium, { color: c.onSecondaryContainer }]}>{label}</Text>
        </View>
        <Pressable accessibilityRole="button" accessibilityLabel="Не треба" onPress={onDismiss} style={styles.close}>
          <Icon name="close" color={c.onSecondaryContainer} size={t.size.iconSm} />
        </Pressable>
      </View>
      <View style={[styles.row, { gap: t.space.md }]}>
        <View style={styles.stack} aria-hidden>
          {photos.slice(0, 2).map((src, i) => (
            <Image key={i} source={imageSource(src)} style={[styles.stackPhoto, { left: i * 36, borderColor: c.iconPlate }]} />
          ))}
        </View>
        <View style={styles.flex}>
          <Text style={[t.type.titleMedium, { color: c.onSecondaryContainer }]}>{title}</Text>
          <Text style={[t.type.bodyMedium, { color: c.onSecondaryContainer }]}>{subtitle}</Text>
        </View>
        {price !== null ? (
          <View style={styles.price}>
            <Text style={[t.type.titleLarge, { color: c.onSecondaryContainer }]}>{formatPrice(price)}</Text>
            {compare ? (
              <View style={[styles.row, { gap: t.size.tagGap }]}>
                <Text style={[t.type.bodySmall, styles.strike, { color: c.onSecondaryContainer }]}>{`${compare.approx ? '~' : ''}${formatPrice(compare.minor)}`}</Text>
                <View style={[styles.pill, { backgroundColor: c.iconPlate, borderRadius: t.radius.full }]}>
                  <Text style={[t.type.labelMedium, { color: c.onSecondaryContainer }]}>{formatDiscount(price, compare.minor)}</Text>
                </View>
              </View>
            ) : null}
          </View>
        ) : null}
      </View>
      <AppButton size="medium" icon="add" label={action} loading={busy} disabled={busy} onPress={onAction} />
    </View>
  );
}

/** «Знайдено на фото»: чернетки з розпізнаних позицій, позиції для перевірки, пропозиція набору. */
export function ResultsScreen({ jobId, recognition, lots, menu, onOpenLot, onSaved, onPublished, onClose, onMakeSurprise }: {
  jobId: string;
  recognition: RecognitionService;
  lots: LotsService;
  /** Для назви «Сюрприз · <категорія>» на картці пропозиції. */
  menu?: MenuService;
  /** «Зробити сюрпризом»: майстер із позначеними й запропонованими позиціями меню (PRD 4.13.5). */
  onMakeSurprise?: (prefill: { checked: string[]; suggested: string[] }) => void;
  onOpenLot: (lotId: string) => void;
  onSaved: () => void;
  onPublished: (count: number) => void;
  onClose: () => void;
}) {
  const t = useTheme();
  const c = t.colors;
  const [items, setItems] = useState<RecognitionItem[] | null>(null);
  const [drafts, setDrafts] = useState<Record<string, StaffLot>>({});
  const [bundle, setBundle] = useState<BundleSuggestion | null>(null);
  const [bundleAdded, setBundleAdded] = useState(false);
  const published = useRef<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [bundleBusy, setBundleBusy] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [confirmExit, setConfirmExit] = useState(false);
  const [surpriseDismissed, setSurpriseDismissed] = useState(false);
  const [surpriseQuote, setSurpriseQuote] = useState<SurpriseQuote | null>(null);
  const [surpriseCategory, setSurpriseCategory] = useState<string | null>(null);
  const [chosenTab, setTab] = useState<ResultsTab>('dishes');

  const loadDraft = useCallback(async (lotId: string) => {
    const lot = await lots.get(lotId);
    setDrafts((d) => ({ ...d, [lotId]: lot }));
  }, [lots]);

  useEffect(() => {
    let alive = true;
    recognition.getJob(jobId).then(async (job) => {
      if (!alive) return;
      setItems(job.items);
      setBundle(job.bundle_suggestion ?? null);
      await Promise.all(job.items.filter((i) => i.lot_id).map((i) => loadDraft(i.lot_id as string)));
    }).catch(() => {
      if (!alive) return;
      setLoadFailed(true);
      setError('Не вдалося завантажити результат. Спробуйте ще раз.');
    });
    return () => {
      alive = false;
    };
  }, [jobId, recognition, loadDraft, reloadKey]);

  const retryLoad = () => {
    setLoadFailed(false);
    setError(null);
    setReloadKey((k) => k + 1);
  };

  const accepted = (items ?? []).filter((i) => i.lot_id && (i.review_status === 'auto_accepted' || i.review_status === 'accepted'));
  const pending = (items ?? []).filter((i) => i.review_status === 'pending_review');

  const decide = async (item: RecognitionItem, decision: 'accept' | 'reject', fix: { name: string; quantity: number }) => {
    setError(null);
    try {
      const next = await recognition.review(jobId, item.id, decision, decision === 'accept' ? fix : undefined);
      if (next.lot_id) await loadDraft(next.lot_id);
      setItems((list) => (list ?? []).map((i) => (i.id === item.id ? next : i)));
    } catch {
      setError(SAVE_ERROR);
    }
  };

  const addBundle = async () => {
    if (!bundle || bundleBusy) return;
    setBundleBusy(true);
    setError(null);
    try {
      await lots.create({ name: bundle.name, base_price_minor: bundle.price_minor, regular_price_minor: bundle.regular_price_minor, quantity: bundle.quantity, pickup_to: Object.values(drafts)[0]?.pickup_to ?? new Date().toISOString(), bundle_items: bundle.items, photo: BUNDLE_PHOTOS[0] });
      setBundle(null);
      setBundleAdded(true);
    } catch {
      setError(SAVE_ERROR);
    } finally {
      setBundleBusy(false);
    }
  };

  const publishAll = async () => {
    setBusy(true);
    setError(null);
    const ids = accepted.map((i) => i.lot_id as string);
    // Уже опубліковані (повтор після збою) не публікуємо вдруге (П16 експертної оцінки).
    const done = new Set(published.current);
    try {
      for (const id of ids) {
        if (done.has(id)) continue;
        await lots.publish(id);
        done.add(id);
      }
      onPublished(ids.length);
    } catch {
      setError(done.size > 0 ? `Опубліковано ${done.size} з ${ids.length}. Спробуйте ще раз для решти.` : 'Не вдалося опублікувати лоти. Перевірте звʼязок і спробуйте ще раз.');
    } finally {
      published.current = done;
      setBusy(false);
    }
  };

  // Сюрприз зі страв фото: чернетки окремих страв лишаються (PRD 4.14.2).
  const prefill = surprisePrefill(items ?? []);
  const prefillKey = prefill.checked.join(',');
  useEffect(() => {
    if (!onMakeSurprise || !prefillKey) return;
    let alive = true;
    const ids = prefillKey.split(',');
    lots.quoteSurprise(ids).then((q) => alive && setSurpriseQuote(q), () => undefined);
    if (menu) {
      Promise.all([menu.list(), menu.categories()]).then(([list, categories]) => {
        const first = list.find((m) => m.id === ids[0]);
        if (alive) setSurpriseCategory(categories.find((cat) => cat.id === first?.category_id)?.name ?? null);
      }, () => undefined);
    }
    return () => {
      alive = false;
    };
  }, [lots, menu, onMakeSurprise, prefillKey]);
  const showSurprise = Boolean(onMakeSurprise) && !surpriseDismissed && (items ?? []).some((i) => i.review_status !== 'rejected');
  const dishes = prefill.checked.length;

  const n = accepted.length;

  // Вкладки «Страви · Набір · Сюрприз» (рішення Марії 2026-12-22, макети 33a–33c): вкладка пропозиції є, лише коли є пропозиція.
  const found = pending.length + n;
  const tabs: SegmentItem<ResultsTab>[] = [
    { value: 'dishes', label: found > 0 ? `Страви ${found}` : 'Страви' },
    // Лічильник на вкладках пропозицій — щоб касир на «Стравах» бачив, що там щось є (П4, рішення Марії 2026-12-29).
    ...(bundle ? [{ value: 'bundle' as const, label: 'Набір 1' }] : []),
    ...(showSurprise ? [{ value: 'surprise' as const, label: 'Сюрприз 1' }] : []),
  ];
  const tab = tabs.some((x) => x.value === chosenTab) ? chosenTab : 'dishes';
  const close = () => (pending.length > 0 ? setConfirmExit(true) : onClose());

  return (
    <SafeAreaView style={[styles.flex, { backgroundColor: c.screen }]}>
      <TopBar title="Знайдено на фото" onClose={close} />
      <ConfirmDialog
        visible={confirmExit}
        title="Вийти з результатів?"
        text={`Ще ${pending.length} ${plural(pending.length, ['позиція не перевірена', 'позиції не перевірені', 'позицій не перевірено'])}. ${pending.length === 1 ? 'Вона зникне' : 'Вони зникнуть'} зі списку.`}
        emphasis={`${pending.length} ${plural(pending.length, ['позиція', 'позиції', 'позицій'])}`}
        icon="logout"
        confirmLabel="Вийти"
        destructive
        cancelLabel="Лишитися"
        onConfirm={() => { setConfirmExit(false); onClose(); }}
        onCancel={() => setConfirmExit(false)}
      />
      {items === null && !error ? (
        <View style={styles.center}><ActivityIndicator accessibilityLabel="Завантажуємо" color={c.primary} /></View>
      ) : (
        <>
          {tabs.length > 1 ? (
            <View style={{ paddingHorizontal: t.space.lg, paddingBottom: t.space.lg }}>
              <SegmentTabs items={tabs} value={tab} onChange={setTab} />
            </View>
          ) : null}
          <ScrollView contentContainerStyle={{ paddingHorizontal: t.space.lg, paddingBottom: t.space.lg, gap: t.space.sm }}>
          {error ? <View style={{ marginBottom: t.space.sm }}><Banner kind="error" icon="error" text={error} /></View> : null}
          {loadFailed ? (
            <AppButton variant="tonal" size="medium" icon="refresh" label="Спробувати ще раз" onPress={retryLoad} />
          ) : null}
          {tab === 'dishes' && n > 0 ? <View style={{ marginBottom: t.space.sm }}><Banner kind="ok" icon="check_circle" text={`Розпізнано ${n} ${plural(n, ['позицію', 'позиції', 'позицій'])}. Перевірте й опублікуйте.`} /></View> : null}
          {tab === 'dishes' && bundleAdded ? <View style={{ marginBottom: t.space.sm }}><Banner kind="info" icon="bolt" text="Набір додано до чернеток" /></View> : null}
          {/* Невпевнені позиції («Перевірте») — найпершими, вони чекають рішення касира (рішення Марії, 2026-12-10). */}
          {tab === 'dishes' && pending.map((i) => (
            <ReviewCard key={i.id} item={i} photo={recognition.photoOf(jobId)} onDecide={(d, fix) => decide(i, d, fix)} />
          ))}
          {tab === 'bundle' && bundle ? (
            <SuggestionCard
              label="Пропонуємо набір"
              icon="bolt"
              title={bundle.name}
              subtitle={bundle.items.map((i) => i.name).join(' і ')}
              photos={BUNDLE_PHOTOS}
              price={bundle.price_minor}
              compare={{ minor: bundle.regular_price_minor }}
              action="Додати набір до чернеток"
              busy={bundleBusy}
              onAction={() => void addBundle()}
              onDismiss={() => setBundle(null)}
            />
          ) : null}
          {tab === 'surprise' && onMakeSurprise ? (
            <SuggestionCard
              label="Можна зробити сюрпризом"
              icon="shopping_bag"
              title={surpriseCategory ? `Сюрприз · ${surpriseCategory}` : 'Сюрприз'}
              subtitle={
                dishes === 0
                  ? 'Позначте страви з меню в майстрі'
                  : `${dishes} ${plural(dishes, ['страва', 'страви', 'страв'])}${surpriseQuote ? ` · на ~${formatPrice(surpriseQuote.estimated_value_minor)}` : ''}`
              }
              photos={accepted.map((i) => drafts[i.lot_id as string]?.photo).filter((p): p is NonNullable<typeof p> => Boolean(p))}
              price={dishes > 0 ? (surpriseQuote?.suggested_price_minor ?? null) : null}
              compare={dishes > 0 && surpriseQuote ? { minor: surpriseQuote.estimated_value_minor, approx: true } : null}
              action="Зробити сюрпризом"
              busy={false}
              onAction={() => onMakeSurprise(prefill)}
              onDismiss={() => setSurpriseDismissed(true)}
            />
          ) : null}
          {tab === 'dishes' && accepted.map((i) => {
            const lot = drafts[i.lot_id as string];
            return lot ? <LotCard key={i.id} lot={lot} onPress={() => onOpenLot(lot.id)} /> : null;
          })}
          </ScrollView>
        </>
      )}
      <BottomActions>
        <ButtonRow>
          <AppButton variant="outlined" label="Готово" onPress={onSaved} />
          <AppButton label="Опублікувати всі" onPress={publishAll} loading={busy} disabled={busy || n === 0} />
        </ButtonRow>
      </BottomActions>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  row: { flexDirection: 'row', alignItems: 'center' },
  start: { alignSelf: 'flex-start' },
  between: { justifyContent: 'space-between' },
  box: {},
  tag: { flexDirection: 'row', alignItems: 'center', gap: size.tagGap, paddingVertical: space.xs, paddingLeft: space.sm, paddingRight: space.md },
  close: { width: size.touchMin, height: size.touchMin, alignItems: 'center', justifyContent: 'center' },
  stack: { width: 92, height: size.thumb },
  stackPhoto: { position: 'absolute', top: 0, width: size.thumb, height: size.thumb, borderRadius: radius.lg, borderWidth: 2 },
  price: { alignItems: 'flex-end', gap: space.xs },
  strike: { textDecorationLine: 'line-through' },
  pill: { paddingHorizontal: space.sm, paddingVertical: 2 },
});
