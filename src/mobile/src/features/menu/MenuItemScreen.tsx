import { useEffect, useState } from 'react';
import { ActivityIndicator, Image, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Menu } from 'react-native-paper';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Icon } from '../../components/icons/Icon';
import { AppButton, BottomActions, Banner, ConfirmDialog, EmptyState, FilterChip, MenuOption, TextField, TopBar } from '../../components/ui';
import { ALLERGEN_LABEL, imageSource, toMinor } from '../../data/format';
import { DELETE_FAILED_TEXT, MENU_NAME_MAX, MENU_PRICE_MAX_MINOR, MenuError, menuLoadError, menuSaveErrorText, type Category, type MenuErrorCode, type MenuItem, type MenuService } from '../../data/menu';
import { posStatus, type PosService, type PosStatus } from '../../data/pos';
import { DISCOUNT_RANGE_TEXT, isValidDiscount, parsePercent } from '../../data/pricing';
import type { AllergenCode } from '../../data/types';
import { size, space, useTheme } from '../../theme';

const ALLERGENS = Object.keys(ALLERGEN_LABEL) as AllergenCode[];

type Load = { state: 'loading' } | { state: 'error'; code: MenuErrorCode } | { state: 'ready'; item: MenuItem | null; categories: Category[]; pos: PosStatus };
interface Form {
  name: string;
  price: string;
  categoryId: string;
  allergens: AllergenCode[];
  /** Собівартість, ₴ і знижка позиції, % — лише адміністратор; порожньо — невідома / діє знижка закладу. */
  cost: string;
  discount: string;
}

/** Однаковий відбиток форми для порівняння з початковими значеннями (порядок алергенів не важливий). */
const fingerprint = (f: Form) => JSON.stringify({ ...f, allergens: [...f.allergens].sort() });

const fromMinor = (minor: number) => (minor % 100 ? (minor / 100).toFixed(2).replace('.', ',') : String(minor / 100));

/** Порожнє поле — `null`; інакше число або `undefined`, якщо значення неправильне. */
const optional = <T,>(v: string, parse: (s: string) => T | null): T | null | undefined => (v.trim() ? (parse(v) ?? undefined) : null);
const parseDiscount = (v: string) => {
  const n = parsePercent(v);
  return isValidDiscount(n) ? n : null;
};
const parseCost = (v: string) => {
  const n = toMinor(v);
  return n !== null && n <= MENU_PRICE_MAX_MINOR ? n : null;
};

/**
 * «Позиція меню»: для позицій з каси змінюються лише категорія, знижка й алергени; `itemId = 'new'` — нова позиція вручну.
 * Собівартість і знижку позиції сервер повертає лише адміністраторові — без цих ключів полів немає.
 */
export function MenuItemScreen({ itemId, service, posService, onBack, onSaved, onDeleted }: { itemId: string; service: MenuService; posService: PosService; onBack: () => void; onSaved: () => void; onDeleted?: () => void }) {
  const t = useTheme();
  const c = t.colors;
  const isNew = itemId === 'new';
  const [load, setLoad] = useState<Load>({ state: 'loading' });
  const [form, setForm] = useState<Form>({ name: '', price: '', categoryId: '', allergens: [], cost: '', discount: '' });
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [initial, setInitial] = useState<string | null>(null);
  const [askDelete, setAskDelete] = useState(false);
  const [confirmExit, setConfirmExit] = useState(false);

  useEffect(() => {
    let alive = true;
    Promise.all([isNew ? Promise.resolve(null) : service.get(itemId), service.categories(), posStatus(posService)]).then(
      ([item, categories, pos]) => {
        if (!alive) return;
        setLoad({ state: 'ready', item, categories, pos });
        const loaded: Form = item
          ? {
              name: item.name,
              price: fromMinor(item.base_price_minor),
              categoryId: item.category_id,
              allergens: [...item.allergens],
              cost: item.cost_price_minor != null ? fromMinor(item.cost_price_minor) : '',
              discount: item.discount_percent != null ? String(item.discount_percent) : '',
            }
          : { name: '', price: '', categoryId: categories[0]?.id ?? '', allergens: [], cost: '', discount: '' };
        setForm(loaded);
        setInitial(fingerprint(loaded));
      },
      (e: unknown) => alive && setLoad({ state: 'error', code: e instanceof MenuError ? e.code : 'NETWORK' }),
    );
    return () => {
      alive = false;
    };
  }, [service, posService, itemId, isNew, reloadKey]);

  const title = isNew ? 'Нова позиція' : 'Позиція меню';
  if (load.state !== 'ready') {
    return (
      <SafeAreaView style={[styles.flex, { backgroundColor: c.surface }]}>
        <TopBar title={title} onBack={onBack} />
        <View style={[styles.flex, styles.center]}>
          {load.state === 'loading' ? (
            <ActivityIndicator accessibilityLabel="Завантажуємо" color={c.primary} size="large" />
          ) : (
            <EmptyState {...menuLoadError(load.code, 'Не вдалося відкрити позицію. Перевірте звʼязок і спробуйте ще раз.')} actionLabel="Спробувати ще раз" onAction={() => { setLoad({ state: 'loading' }); setReloadKey((k) => k + 1); }} />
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
  // Нову позицію створює лише адміністратор; у наявної поля є, коли сервер їх повернув (адміністратору).
  const admin = !item || 'cost_price_minor' in item || 'discount_percent' in item;
  const priceMinor = toMinor(form.price);
  const cost = optional(form.cost, parseCost);
  const discount = optional(form.discount, parseDiscount);
  const errors = {
    name: fromPos ? null : !form.name.trim() ? 'Вкажіть назву' : form.name.trim().length > MENU_NAME_MAX ? `Не довше ${MENU_NAME_MAX} символів` : null,
    price: fromPos ? null : priceMinor === null || priceMinor < 1 || priceMinor > MENU_PRICE_MAX_MINOR ? 'Вкажіть ціну, наприклад 95 або 95,50' : null,
    cost: fromPos || !admin || cost !== undefined ? null : 'Вкажіть собівартість, наприклад 38 або 38,50',
    discount: !admin || discount !== undefined ? null : DISCOUNT_RANGE_TEXT,
  };
  const show = (key: keyof typeof errors) => (touched ? errors[key] : null);
  const category = categories.find((x) => x.id === form.categoryId);

  // Видалити можна лише позицію, додану вручну (кадри Figma 56, 56a); позицію з каси видаляють у касі (кадр 57).
  const canDelete = Boolean(item && !fromPos && onDeleted);
  const remove = async () => {
    if (!item || !onDeleted) return;
    setAskDelete(false);
    setError(null);
    setBusy(true);
    try {
      await service.remove(item.id);
      onDeleted();
    } catch {
      setError(DELETE_FAILED_TEXT);
    } finally {
      setBusy(false);
    }
  };

  const save = async () => {
    setTouched(true);
    setError(null);
    if (Object.values(errors).some(Boolean)) return;
    setBusy(true);
    try {
      // Алергени — у порядку довідника, щоб збереження не залежало від порядку натискань.
      const allergens = ALLERGENS.filter((a) => form.allergens.includes(a));
      // Собівартість позиції з каси задає каса — її не надсилаємо; знижку можна змінювати завжди.
      const pricing = admin ? { ...(fromPos ? {} : { cost_price_minor: cost ?? null }), discount_percent: discount ?? null } : {};
      if (!item) {
        await service.create({ name: form.name.trim(), base_price_minor: priceMinor ?? 0, category_id: form.categoryId, allergens, ...pricing });
      } else if (fromPos) {
        await service.update(item.id, { version: item.version, category_id: form.categoryId, allergens, ...pricing });
      } else {
        await service.update(item.id, { version: item.version, name: form.name.trim(), base_price_minor: priceMinor ?? 0, category_id: form.categoryId, allergens, ...pricing });
      }
      onSaved();
    } catch (e) {
      setError(menuSaveErrorText(e instanceof MenuError ? e.code : 'NETWORK'));
    } finally {
      setBusy(false);
    }
  };

  const priceField = (
    <TextField containerStyle={styles.flex} label="Ціна, ₴" value={form.price} onChangeText={(price) => set({ price })} disabled={fromPos} keyboardType="decimal-pad" error={show('price')} />
  );
  const categoryPicker = (
    <Menu
      visible={menuOpen}
      onDismiss={() => setMenuOpen(false)}
      anchorPosition="bottom"
      contentStyle={{ backgroundColor: c.card }}
      anchor={
        <Pressable accessibilityRole="button" accessibilityLabel={`Категорія: ${category?.name ?? 'не вибрано'}`} onPress={() => setMenuOpen(true)}>
          {/* Усередині кнопки — лише неінтерактивне поле й декоративний шеврон (без «кнопки в кнопці» у вебі). */}
          <View pointerEvents="none">
            <TextField label="Категорія" value={category?.name ?? ''} editable={false} trailingIcon="arrow_drop_down" accessible={false} importantForAccessibility="no-hide-descendants" />
          </View>
        </Pressable>
      }
    >
      {categories.map((cat) => (
        <MenuOption
          key={cat.id}
          title={cat.name}
          titleStyle={t.type.titleMedium}
          onPress={() => {
            set({ categoryId: cat.id });
            setMenuOpen(false);
          }}
        />
      ))}
    </Menu>
  );

  return (
    <SafeAreaView style={[styles.flex, { backgroundColor: c.surface }]}>
      <TopBar title={title} onBack={back} />
      <ConfirmDialog visible={confirmExit} title="Вийти без збереження?" text="Зміни в цій позиції меню не збережуться." confirmLabel="Вийти без збереження" cancelLabel="Лишитися" destructive onConfirm={() => { setConfirmExit(false); onBack(); }} onCancel={() => setConfirmExit(false)} />
      <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={{ paddingHorizontal: t.space.lg, paddingBottom: t.space.lg, gap: t.space.xl }} keyboardShouldPersistTaps="handled">
          {item ? (
            <View style={[styles.photo, { borderRadius: t.radius.photo, backgroundColor: c.surfaceVariant, padding: t.space.md }]}>
              {item.photo !== null ? <Image source={imageSource(item.photo)} style={StyleSheet.absoluteFill} resizeMode="cover" /> : null}
              <View style={[styles.label, { backgroundColor: c.card, borderRadius: t.radius.full, gap: t.size.tagGap }]}>
                <Icon name={fromPos ? 'cached' : 'edit'} color={c.primary} size={t.size.iconSm} />
                <Text style={[t.type.labelLarge, { color: c.onSurface }]}>{fromPos ? `З каси ${provider}` : 'Додано вручну'}</Text>
              </View>
            </View>
          ) : null}
          {fromPos ? (
            <Banner
              kind="info"
              icon="calculate"
              text={admin ? `Назва, ціна, собівартість і видалення — у ${provider}. Тут — категорія, знижка й алергени.` : `Назва й ціна змінюються в ${provider}. Тут — категорія й алергени.`}
            />
          ) : null}
          {error ? <Banner kind="error" icon="error" text={error} /> : null}
          <View testID="menu-fields" style={{ gap: t.space.sm }}>
          <TextField label="Назва" value={form.name} onChangeText={(name) => set({ name })} disabled={fromPos} error={show('name')} maxLength={MENU_NAME_MAX} />
          {admin ? (
            <>
              <View style={[styles.row, styles.top, { gap: t.space.md }]}>
                {priceField}
                <TextField containerStyle={styles.flex} label="Собівартість, ₴" value={form.cost} onChangeText={(cost) => set({ cost })} disabled={fromPos} keyboardType="decimal-pad" error={show('cost')} />
              </View>
              {categoryPicker}
              <TextField
                label="Знижка для цієї страви, %"
                value={form.discount}
                onChangeText={(discount) => set({ discount })}
                keyboardType="number-pad"
                maxLength={3}
                error={show('discount')}
                hint="Порожньо — діє знижка закладу"
              />
            </>
          ) : (
            <View style={[styles.row, styles.top, { gap: t.space.md }]}>
              {priceField}
              <View style={styles.flex}>{categoryPicker}</View>
            </View>
          )}
          </View>
          <View style={{ gap: t.space.md }}>
            <View style={{ gap: t.space.xs }}>
              <Text style={[t.type.titleSmall, { color: c.onSurface }]}>Алергени</Text>
              <Text style={[t.type.bodyMedium, { color: c.onSurfaceVariant }]}>Покупець бачить їх на картці лота.</Text>
            </View>
            <View style={[styles.chips, { gap: t.space.sm }]}>
              {ALLERGENS.map((a) => (
                <FilterChip key={a} label={ALLERGEN_LABEL[a]} selected={form.allergens.includes(a)} onPress={() => toggle(a)} />
              ))}
            </View>
          </View>
          {canDelete ? (
            <View style={styles.start}>
              <AppButton variant="text" icon="delete" label="Видалити позицію" disabled={busy} onPress={() => setAskDelete(true)} />
            </View>
          ) : null}
        </ScrollView>
      </KeyboardAvoidingView>
      <ConfirmDialog
        visible={askDelete}
        title="Видалити позицію з меню?"
        text={`${item?.name ?? ''} зникне з меню, відновити позицію не вийде. Опубліковані лоти з нею залишаться до кінця видачі.`}
        icon="delete"
        confirmLabel="Видалити"
        destructive
        onConfirm={remove}
        onCancel={() => setAskDelete(false)}
      />
      <BottomActions>
        <AppButton label="Зберегти" onPress={save} loading={busy} disabled={busy} />
      </BottomActions>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  center: { alignItems: 'center', justifyContent: 'center' },
  row: { flexDirection: 'row', alignItems: 'center' },
  top: { alignItems: 'flex-start' },
  photo: { height: 180, overflow: 'hidden', justifyContent: 'flex-end' },
  label: { flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', paddingVertical: size.tagPadY, paddingLeft: size.tagPadLeft, paddingRight: space.md },
  chips: { flexDirection: 'row', flexWrap: 'wrap' },
  start: { alignSelf: 'flex-start' },
});
