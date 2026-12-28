import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import { TextInput } from 'react-native-paper';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Icon, type IconName } from '../../components/icons/Icon';
import { AppButton, Banner, ConfirmDialog, EmptyState, FieldHint, IconChip, Tag, TextField, Toggle, TopBar } from '../../components/ui';
import { normalizePosterAccount, PosError, validatePosConnect, type PosConnection, type PosErrorCode, type PosImportRun, type PosRunErrorCode, type PosService, type PosSettingsInput } from '../../data/pos';
import { formatTime } from '../../data/format';
import { useTheme } from '../../theme';

const MONTHS = ['січня', 'лютого', 'березня', 'квітня', 'травня', 'червня', 'липня', 'серпня', 'вересня', 'жовтня', 'листопада', 'грудня'];
const NETWORK_TEXT = 'Перевірте звʼязок і спробуйте ще раз.';
const FORBIDDEN_TEXT = 'Немає доступу до цієї дії. Увійдіть під іншим обліковим записом.';
const UNAVAILABLE_TEXT = 'Poster зараз недоступний. Спробуйте ще раз за кілька хвилин.';
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

const codeOf = (e: unknown): PosErrorCode => (e instanceof PosError ? e.code : 'NETWORK');

/** Дата запуску в журналі: «Сьогодні, 21:00», «Вчора, 21:00», «20 грудня, 21:00». */
export function runDate(iso: string, now = new Date()): string {
  const d = new Date(iso);
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((day(now) - day(d)) / 86_400_000);
  const head = diff === 0 ? 'Сьогодні' : diff === 1 ? 'Вчора' : `${d.getDate()} ${MONTHS[d.getMonth()]}`;
  return `${head}, ${formatTime(iso)}`;
}

const RUN_ERROR: Record<PosRunErrorCode, string> = {
  token_rejected: 'Poster не прийняв ключ',
  pos_unavailable: 'Poster недоступний',
  internal_error: 'збій на сервері',
};

/** Банер екрана «12 Каса · помилка імпорту». */
const IMPORT_ERROR: Record<PosRunErrorCode, string> = {
  token_rejected: 'Не вдалося імпортувати залишки. Poster не прийняв ключ — підключіть касу ще раз.',
  pos_unavailable: 'Не вдалося імпортувати залишки. Poster зараз недоступний — спробуйте ще раз.',
  internal_error: 'Не вдалося імпортувати залишки. Спробуйте ще раз.',
};

const WARNING: Record<NonNullable<PosImportRun['warning_code']>, string> = {
  discrepancy: 'Залишок у касі менший за замовлення',
  floor_above_menu: 'Собівартість вища за ціну меню',
  pickup_window_passed: 'Вікно видачі вже минуло',
};

function runSummary(r: PosImportRun): string {
  if (r.status === 'failed') return `Не вдалося: ${RUN_ERROR[r.error_code ?? 'internal_error']}`;
  if (r.status === 'queued' || r.status === 'running') return 'Імпорт триває…';
  if (r.status === 'skipped') return 'Пропущено: касу відключено';
  return `Створено ${r.created}, оновлено ${r.updated}, пропущено ${r.skipped}`;
}

/** Помилки підключення, які показуються під полем акаунта. */
const ACCOUNT_ERROR_TEXT = {
  ACCOUNT_TAKEN: 'Цей акаунт Poster уже підключено до іншого закладу.',
} as const;

/** Хибний ключ чи ключ іншого акаунта — один загальний текст, як «неправильний логін або пароль»: не підказуємо, яке поле хибне (рішення Марії 2026-12-28). */
const CREDENTIALS_TEXT = 'Акаунт або ключ інтеграції неправильні. Перевірте обидва поля й спробуйте ще раз.';

function connectErrorText(code: PosErrorCode): string {
  if (code === 'FORBIDDEN') return FORBIDDEN_TEXT;
  if (code === 'TOKEN_REJECTED' || code === 'ACCOUNT_MISMATCH') return CREDENTIALS_TEXT;
  if (code === 'UNAVAILABLE') return 'Не вдалося перевірити ключ: Poster зараз недоступний. Спробуйте ще раз за кілька хвилин.';
  if (code === 'VALIDATION') return 'Сервер не прийняв дані. Перевірте акаунт і ключ.';
  return `Не вдалося підключити касу. ${NETWORK_TEXT}`;
}

function actionErrorText(code: PosErrorCode, what: string): string {
  if (code === 'FORBIDDEN') return FORBIDDEN_TEXT;
  if (code === 'UNAVAILABLE') return UNAVAILABLE_TEXT;
  return `Не вдалося ${what}. ${NETWORK_TEXT}`;
}

type Load = { state: 'loading' } | { state: 'error'; code: PosErrorCode } | { state: 'ready'; conn: PosConnection | null };
type Journal = { state: 'loading' } | { state: 'error' } | { state: 'ready'; runs: PosImportRun[] };

/** Запис журналу імпортів: стан (колір + іконка + текст), підсумки й мітка порога собівартості. */
function RunCard({ run }: { run: PosImportRun }) {
  const t = useTheme();
  const c = t.colors;
  const failed = run.status === 'failed';
  const busy = run.status === 'queued' || run.status === 'running';
  const icon: IconName = failed ? 'error' : busy ? 'schedule' : run.status === 'skipped' ? 'block' : 'check_circle';
  return (
    <View style={[styles.row, { backgroundColor: c.card, borderRadius: t.radius.card, padding: t.space.md, gap: t.space.md }]}>
      <IconChip icon={icon} color={failed ? c.error : c.primary} background={failed ? c.errorContainer : c.primaryContainer} radius={t.radius.plate} />
      <View style={[styles.flex, { gap: t.space.xs }]}>
        <Text style={[t.type.titleMedium, { color: c.onSurface }]}>{runDate(run.created_at)}</Text>
        <Text style={[t.type.bodySmall, { color: c.onSurfaceVariant }]}>{runSummary(run)}</Text>
        {run.floor_applied > 0 ? <Tag tone="warning" icon="sell" label={`Ціну піднято до собівартості · ${run.floor_applied}`} /> : null}
        {run.warning_code ? <Tag tone="warning" icon="warning" label={WARNING[run.warning_code]} /> : null}
      </View>
    </View>
  );
}

/**
 * «Каса» адміністратора (Figma 09–12): підключення Poster акаунтом і ключем інтеграції, налаштування щоденного
 * імпорту, журнал імпортів і відключення. Ключ лише надсилається на сервер: після підключення його ніде не видно.
 */
export function PosScreen({ service, onBack }: { service: PosService; onBack: () => void }) {
  const t = useTheme();
  const c = t.colors;
  const [load, setLoad] = useState<Load>({ state: 'loading' });
  const [reloadKey, setReloadKey] = useState(0);
  const [journal, setJournal] = useState<Journal>({ state: 'loading' });
  // Форма підключення
  const [reconnect, setReconnect] = useState(false);
  const [account, setAccount] = useState('');
  const [token, setToken] = useState('');
  const [showToken, setShowToken] = useState(false);
  const [touched, setTouched] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [connectError, setConnectError] = useState<PosErrorCode | null>(null);
  // Підключена каса
  const [importTime, setImportTime] = useState('');
  const [pickup, setPickup] = useState('');
  const [fieldErrors, setFieldErrors] = useState<{ time: string | null; pickup: string | null }>({ time: null, pickup: null });
  const [settingsError, setSettingsError] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);
  const [confirmOff, setConfirmOff] = useState(false);
  const [disconnectError, setDisconnectError] = useState<string | null>(null);

  const showConn = useCallback((conn: PosConnection | null) => {
    setLoad({ state: 'ready', conn });
    if (conn) {
      setImportTime(conn.import_time ?? '');
      setPickup(conn.pickup_from && conn.pickup_to ? `${conn.pickup_from}–${conn.pickup_to}` : '');
    }
  }, []);

  const loadJournal = useCallback(() => {
    setJournal((j) => (j.state === 'ready' ? j : { state: 'loading' }));
    return service.listImports().then(
      (runs) => setJournal({ state: 'ready', runs }),
      () => setJournal({ state: 'error' }),
    );
  }, [service]);

  useEffect(() => {
    let alive = true;
    service.get().then(
      (conn) => {
        if (!alive) return;
        showConn(conn);
        if (conn) void loadJournal();
      },
      (e: unknown) => alive && setLoad({ state: 'error', code: codeOf(e) }),
    );
    return () => {
      alive = false;
    };
  }, [service, showConn, loadJournal, reloadKey]);

  const conn = load.state === 'ready' ? load.conn : null;
  const formMode = load.state === 'ready' && (!conn || reconnect);

  const errors = validatePosConnect({ account, token });
  const accountError = touched ? errors.account : connectError === 'ACCOUNT_TAKEN' ? ACCOUNT_ERROR_TEXT[connectError] : null;
  const tokenError = touched && errors.token ? errors.token : null;
  const connectProblem = connectError && connectError !== 'ACCOUNT_TAKEN' ? connectErrorText(connectError) : null;

  const submit = async () => {
    if (errors.account || errors.token) {
      setTouched(true);
      return;
    }
    setTouched(false);
    setConnectError(null);
    setConnecting(true);
    try {
      const next = await service.connect({ account: normalizePosterAccount(account), token: token.trim() });
      setToken('');
      setShowToken(false);
      setReconnect(false);
      showConn(next);
      void loadJournal();
    } catch (e) {
      setConnectError(codeOf(e));
    } finally {
      setConnecting(false);
    }
  };

  const save = async (patch: PosSettingsInput) => {
    setSettingsError(null);
    try {
      showConn(await service.updateSettings(patch));
    } catch (e) {
      setSettingsError(actionErrorText(codeOf(e), 'зберегти'));
      if (conn) showConn(conn);
    }
  };

  const saveTime = () => {
    if (!conn || importTime === (conn.import_time ?? '')) return;
    const ok = TIME_RE.test(importTime.trim());
    setFieldErrors((f) => ({ ...f, time: ok ? null : 'Вкажіть час у форматі 21:00' }));
    if (ok) void save({ import_time: importTime.trim() });
  };

  const savePickup = () => {
    if (!conn || pickup === `${conn.pickup_from}–${conn.pickup_to}`) return;
    const [from = '', to = ''] = pickup.split(/\s*[–-]\s*/);
    const ok = TIME_RE.test(from) && TIME_RE.test(to) && to > from;
    setFieldErrors((f) => ({ ...f, pickup: ok ? null : 'Вкажіть проміжок у форматі 21:30–22:30' }));
    if (ok) void save({ pickup_from: from, pickup_to: to });
  };

  const togglePublish = (next: boolean) => {
    if (!conn) return;
    setLoad({ state: 'ready', conn: { ...conn, publish_immediately: next } });
    void save({ publish_immediately: next });
  };

  const runImport = async () => {
    setImportError(null);
    setImporting(true);
    try {
      await service.importNow();
      if (conn?.last_error_code) setReloadKey((k) => k + 1);
      else await loadJournal();
    } catch (e) {
      setImportError(actionErrorText(codeOf(e), 'запустити імпорт'));
    } finally {
      setImporting(false);
    }
  };

  const disconnect = async () => {
    setConfirmOff(false);
    setDisconnectError(null);
    try {
      await service.disconnect();
      setAccount('');
      setToken('');
      setReconnect(false);
      setConnectError(null);
      setJournal({ state: 'loading' });
      showConn(null);
    } catch (e) {
      setDisconnectError(actionErrorText(codeOf(e), 'відключити касу'));
    }
  };

  const openReconnect = () => {
    setAccount(conn?.account ?? '');
    setToken('');
    setConnectError(null);
    setTouched(false);
    setReconnect(true);
  };

  const pad = { paddingHorizontal: t.space.lg };
  const footer = (label: string, onPress: () => void, icon?: IconName, busy = false) => (
    <View style={{ paddingHorizontal: t.space.lg, paddingTop: t.space.lg, paddingBottom: t.space.xl }}>
      <AppButton label={label} icon={icon} onPress={onPress} disabled={busy} />
    </View>
  );

  const journalBlock = (
    <View style={{ gap: t.space.sm }}>
      <Text accessibilityRole="header" style={[t.type.titleSmall, { color: c.onSurface, marginTop: t.space.sm }]}>Останні імпорти</Text>
      {journal.state === 'loading' ? (
        <ActivityIndicator color={c.primary} />
      ) : journal.state === 'error' ? (
        <View style={{ backgroundColor: c.card, borderRadius: t.radius.card, padding: t.space.md, gap: t.space.md }}>
          <Text style={[t.type.bodyMedium, { color: c.onSurfaceVariant }]}>{`Не вдалося завантажити журнал імпортів. ${NETWORK_TEXT}`}</Text>
          <AppButton variant="tonal" size="medium" icon="refresh" label="Спробувати ще раз" onPress={() => void loadJournal()} />
        </View>
      ) : journal.runs.length === 0 ? (
        <View style={{ backgroundColor: c.card, borderRadius: t.radius.card, padding: t.space.md }}>
          <Text style={[t.type.bodyMedium, { color: c.onSurfaceVariant }]}>Імпортів ще не було</Text>
        </View>
      ) : (
        journal.runs.map((r) => <RunCard key={r.id} run={r} />)
      )}
    </View>
  );

  let body: React.ReactNode;
  if (load.state === 'loading') {
    body = (
      <View style={styles.center}>
        <ActivityIndicator color={c.primary} />
      </View>
    );
  } else if (load.state === 'error') {
    const forbidden = load.code === 'FORBIDDEN';
    body = (
      <View style={styles.center}>
        <EmptyState
          icon={forbidden ? 'error' : 'cloud_off'}
          tone={forbidden ? 'error' : 'primary'}
          title={forbidden ? 'Немає доступу' : 'Немає зв’язку'}
          text={forbidden ? FORBIDDEN_TEXT : `Не вдалося завантажити дані каси. ${NETWORK_TEXT}`}
          actionLabel={forbidden ? undefined : 'Спробувати ще раз'}
          onAction={forbidden ? undefined : () => {
            setLoad({ state: 'loading' });
            setReloadKey((k) => k + 1);
          }}
        />
      </View>
    );
  } else if (formMode) {
    body = (
      <>
        <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          <ScrollView contentContainerStyle={[pad, { paddingTop: t.space.lg, paddingBottom: t.space.lg, gap: t.space.lg }]} keyboardShouldPersistTaps="handled">
            {connectProblem ? <Banner kind="error" icon="error" text={connectProblem} /> : <Banner kind="info" icon="info" text="Меню й залишки підтягуватимуться з Poster, а лоти створюватимуться автоматично." />}
            <View style={{ gap: t.space.sm }}>
              <TextField
                label="Акаунт Poster"
                background="surface"
                value={account}
                onChangeText={setAccount}
                hint="Частина адреси до .joinposter.com"
                error={accountError}
                autoCapitalize="none"
                autoCorrect={false}
                autoComplete="off"
                textContentType="none"
              />
              <TextField
                label="Ключ інтеграції"
                background="surface"
                value={token}
                onChangeText={setToken}
                hint="Адмінка Poster → Доступ → Інтеграції"
                error={tokenError}
                secureTextEntry={!showToken}
                autoCapitalize="none"
                autoCorrect={false}
                autoComplete="off"
                textContentType="none"
                right={
                  <TextInput.Icon
                    icon={() => <Icon name={showToken ? 'visibility_off' : 'visibility'} color={c.onSurfaceVariant} />}
                    onPress={() => setShowToken((v) => !v)}
                    accessibilityLabel={showToken ? 'Сховати ключ' : 'Показати ключ'}
                    accessibilityRole="button"
                  />
                }
              />
            </View>
          </ScrollView>
        </KeyboardAvoidingView>
        {footer(connecting ? 'Перевіряємо ключ…' : 'Підключити', () => void submit(), undefined, connecting)}
      </>
    );
  } else if (conn?.last_error_code) {
    const code = conn.last_error_code;
    body = (
      <>
        <ScrollView contentContainerStyle={[pad, { paddingTop: t.space.lg, paddingBottom: t.space.lg, gap: t.space.lg }]}>
          <Banner kind="error" icon="error" text={IMPORT_ERROR[code]} />
          {importError ? <FieldHint type="error">{importError}</FieldHint> : null}
          {journalBlock}
        </ScrollView>
        {code === 'token_rejected'
          ? footer('Підключити знову', openReconnect, 'link')
          : footer('Спробувати ще раз', () => void runImport(), 'refresh', importing)}
      </>
    );
  } else if (conn) {
    body = (
      <ScrollView contentContainerStyle={[pad, { paddingTop: t.space.lg, paddingBottom: t.space.xl, gap: t.space.lg }]} keyboardShouldPersistTaps="handled">
        <Banner kind="ok" icon="check_circle" text={`Poster підключено · ${conn.account}`} />
        <View style={{ backgroundColor: c.card, borderRadius: t.radius.card, padding: t.space.md, gap: t.space.md }}>
          <View style={{ gap: t.space.sm }}>
            <TextField
              label="Час щоденного імпорту"
              value={importTime}
              onChangeText={setImportTime}
              onBlur={saveTime}
              onSubmitEditing={saveTime}
              error={fieldErrors.time}
              keyboardType="numbers-and-punctuation"
              autoCorrect={false}
            />
            <TextField
              label="Вікно видачі"
              value={pickup}
              onChangeText={setPickup}
              onBlur={savePickup}
              onSubmitEditing={savePickup}
              error={fieldErrors.pickup}
              keyboardType="numbers-and-punctuation"
              autoCorrect={false}
            />
          </View>
          <View style={[styles.row, { gap: t.space.md }]}>
            <View style={[styles.flex, { gap: t.space.xs }]}>
              <Text style={[t.type.titleMedium, { color: c.onSurface }]}>Публікувати одразу</Text>
              <Text style={[t.type.bodySmall, { color: c.onSurfaceVariant }]}>Якщо вимкнути, лоти спершу стануть чернетками.</Text>
            </View>
            <Toggle value={conn.publish_immediately} onValueChange={togglePublish} accessibilityLabel="Публікувати одразу" />
          </View>
          <Text style={[t.type.bodySmall, { color: c.onSurfaceVariant }]}>
            Лоти створюються з товарів, що мають залишок у Poster. Страви з техкартою додавайте через Snap & Sell.
          </Text>
          {settingsError ? <FieldHint type="error">{settingsError}</FieldHint> : null}
          <AppButton variant="tonal" icon="sync" label={importing ? 'Імпортуємо…' : 'Імпортувати зараз'} onPress={() => void runImport()} disabled={importing} />
          {importError ? <FieldHint type="error">{importError}</FieldHint> : null}
        </View>
        {journalBlock}
        <View style={{ gap: t.space.xs }}>
          <AppButton variant="text" label="Відключити касу" color={c.error} onPress={() => setConfirmOff(true)} />
          {disconnectError ? <FieldHint type="error">{disconnectError}</FieldHint> : null}
        </View>
      </ScrollView>
    );
  }

  return (
    <SafeAreaView style={[styles.flex, { backgroundColor: formMode ? c.surface : c.screen }]}>
      <TopBar title="Каса" onBack={onBack} />
      {body}
      <ConfirmDialog
        visible={confirmOff}
        title="Відключити касу?"
        text="Меню й лоти лишаться, нові імпорти зупиняться."
        icon="calculate"
        confirmLabel="Відключити"
        destructive
        onConfirm={() => void disconnect()}
        onCancel={() => setConfirmOff(false)}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  row: { flexDirection: 'row', alignItems: 'center' },
  center: { flex: 1, justifyContent: 'center', paddingBottom: 120 },
});
