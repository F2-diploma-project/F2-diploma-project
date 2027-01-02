import { useEffect, useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Platform, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { AppButton, Banner, BottomActions, ConfirmDialog, EmptyState, TextField, TopBar } from '../../components/ui';
import { plural } from '../../data/format';
import { DELETE_FAILED_TEXT, MENU_NAME_MAX, MenuError, menuLoadError, type MenuErrorCode, type MenuService } from '../../data/menu';
import { useTheme } from '../../theme';

type Load = { state: 'loading' } | { state: 'error'; code: MenuErrorCode } | { state: 'ready'; name: string; count: number };
type Ask = null | 'delete' | 'not-empty';

/**
 * «Нова категорія» / «Категорія» (кадри Figma 52–55): поле «Назва», «Зберегти» внизу. У наявної категорії під полем —
 * «Видалити категорію»: порожню видаляємо після підтвердження, для категорії з позиціями — пояснення з однією дією
 * (сервер так само відмовляє `CATEGORY_NOT_EMPTY`).
 */
export function CategoryScreen({ categoryId, service, onClose, onSaved, onDeleted }: { categoryId: string; service: MenuService; onClose: () => void; onSaved: () => void; onDeleted: () => void }) {
  const t = useTheme();
  const c = t.colors;
  const isNew = categoryId === 'new';
  const [load, setLoad] = useState<Load>(isNew ? { state: 'ready', name: '', count: 0 } : { state: 'loading' });
  const [reloadKey, setReloadKey] = useState(0);
  const [name, setName] = useState('');
  const [nameError, setNameError] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [ask, setAsk] = useState<Ask>(null);

  useEffect(() => {
    if (isNew) return;
    let alive = true;
    Promise.all([service.categories(), service.list(categoryId)]).then(
      ([categories, items]) => {
        if (!alive) return;
        const found = categories.find((x) => x.id === categoryId);
        if (!found) return setLoad({ state: 'error', code: 'NOT_FOUND' });
        setName(found.name);
        setLoad({ state: 'ready', name: found.name, count: items.length });
      },
      (e: unknown) => alive && setLoad({ state: 'error', code: e instanceof MenuError ? e.code : 'NETWORK' }),
    );
    return () => {
      alive = false;
    };
  }, [service, categoryId, isNew, reloadKey]);

  const title = isNew ? 'Нова категорія' : 'Категорія';

  if (load.state !== 'ready') {
    const failure = load.state === 'error' ? menuLoadError(load.code, 'Не вдалося відкрити категорію. Перевірте звʼязок і спробуйте ще раз.') : null;
    return (
      <SafeAreaView style={[styles.flex, { backgroundColor: c.surface }]}>
        <TopBar title={title} onClose={onClose} />
        <View style={styles.center}>
          {failure ? (
            <EmptyState icon={failure.icon} title={failure.title} text={failure.text} actionLabel="Спробувати ще раз" onAction={() => { setLoad({ state: 'loading' }); setReloadKey((k) => k + 1); }} />
          ) : (
            <ActivityIndicator accessibilityLabel="Завантажуємо" color={c.primary} size="large" />
          )}
        </View>
      </SafeAreaView>
    );
  }

  const save = async () => {
    setProblem(null);
    if (!name.trim()) return setNameError('Вкажіть назву категорії.');
    setNameError(null);
    setBusy(true);
    try {
      if (isNew) await service.createCategory(name);
      else await service.renameCategory(categoryId, name);
      onSaved();
    } catch (e) {
      const code = e instanceof MenuError ? e.code : 'NETWORK';
      if (code === 'CATEGORY_NAME_TAKEN') setNameError('Така категорія вже є. Вкажіть іншу назву.');
      else if (code === 'VALIDATION') setNameError('Вкажіть назву категорії.');
      else setProblem('Не вдалося зберегти. Перевірте звʼязок і спробуйте ще раз.');
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    setAsk(null);
    setProblem(null);
    setBusy(true);
    try {
      await service.deleteCategory(categoryId);
      onDeleted();
    } catch (e) {
      if (e instanceof MenuError && e.code === 'CATEGORY_NOT_EMPTY') setAsk('not-empty');
      else setProblem(DELETE_FAILED_TEXT);
    } finally {
      setBusy(false);
    }
  };

  // Кількість для пояснення: з сервера знаємо лише, що позиції є, — тоді без числа не обходимось, беремо прочитане.
  const count = Math.max(load.count, 1);
  return (
    <SafeAreaView style={[styles.flex, { backgroundColor: c.surface }]}>
      <TopBar title={title} onClose={onClose} />
      <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={{ paddingHorizontal: t.space.lg, paddingBottom: t.space.lg, gap: t.space.lg }} keyboardShouldPersistTaps="handled">
          {problem ? <Banner kind="error" icon="error" text={problem} /> : null}
          <TextField label="Назва" placeholder="Наприклад, Напої" value={name} onChangeText={setName} error={nameError} maxLength={MENU_NAME_MAX} autoCapitalize="sentences" />
          {isNew ? null : (
            <View style={styles.start}>
              <AppButton variant="text" icon="delete" label="Видалити категорію" disabled={busy} onPress={() => setAsk(load.count > 0 ? 'not-empty' : 'delete')} />
            </View>
          )}
        </ScrollView>
      </KeyboardAvoidingView>
      <BottomActions>
        <AppButton label="Зберегти" onPress={save} loading={busy} disabled={busy} />
      </BottomActions>
      <ConfirmDialog
        visible={ask === 'delete'}
        title="Видалити категорію?"
        text={`Категорія «${load.name}» зникне з меню.`}
        icon="delete"
        confirmLabel="Видалити"
        destructive
        onConfirm={remove}
        onCancel={() => setAsk(null)}
      />
      <ConfirmDialog
        visible={ask === 'not-empty'}
        title="Категорію не можна видалити"
        text={`У категорії «${load.name}» ${String(count)} ${plural(count, ['позиція', 'позиції', 'позицій'])}. Спершу перенесіть їх в іншу категорію.`}
        icon="info"
        confirmLabel="Зрозуміло"
        cancelLabel={null}
        onConfirm={() => setAsk(null)}
        onCancel={() => setAsk(null)}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  start: { alignSelf: 'flex-start' },
});
