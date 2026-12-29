import { useEffect, useState } from 'react';
import { ActivityIndicator, Image, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import appConfig from '../../../app.json';
import { Icon, type IconName } from '../../components/icons/Icon';
import { useBottomNavInset } from '../../components/ui/BottomNav';
import { AppButton, ConfirmDialog, ScreenHeader, SegmentTabs } from '../../components/ui';
import { imageSource, plural } from '../../data/format';
import { fiscalStatus, type FiscalService } from '../../data/fiscal';
import { posStatus, type PosService, type PosStatus } from '../../data/pos';
import { initials, type Me, type ProfileService, type TodaySummary } from '../../data/profile';
import { isAnonymized, type StaffService } from '../../data/staff';
import { size, space, useTheme, type ThemePreference } from '../../theme';
import { SettingsDivider, SettingsRow } from './SettingsRow';

const ROLE_LABEL: Record<Me['staff']['role'], string> = { cashier: 'Касир', admin: 'Адміністратор' };
const VERSION = appConfig.expo.version.split('.').slice(0, 2).join('.');

type Load = { state: 'loading' } | { state: 'ready'; me: Me; today: TodaySummary | null; pos: PosStatus | null; fiscal: { connected: boolean } | null; staff: string | null } | { state: 'error' };

/** Підпис рядка «Персонал»: «3 касири · 1 вимкнений» (знеособлених не рахуємо). */
const staffSummary = (list: Awaited<ReturnType<StaffService['list']>>) => {
  const cashiers = list.filter((s) => s.role === 'cashier' && !isAnonymized(s));
  if (!cashiers.length) return 'Ще немає касирів';
  const off = cashiers.filter((s) => !s.is_active).length;
  const head = `${cashiers.length} ${plural(cashiers.length, ['касир', 'касири', 'касирів'])}`;
  return off ? `${head} · ${off} ${plural(off, ['вимкнений', 'вимкнені', 'вимкнених'])}` : head;
};

interface Props {
  /** `admin` — «Налаштування» адміністратора: замість підсумку дня — персонал, каса й ціни лотів. */
  variant?: 'cashier' | 'admin';
  login: string;
  service: ProfileService;
  posService?: PosService;
  /** Рядок «Фіскальні чеки» (лише адміністратор); прихований, коли модуль чеків вимкнено на сервері. */
  fiscalService?: FiscalService;
  onFiscal?: () => void;
  staffService?: Pick<StaffService, 'list'>;
  onStaff?: () => void;
  onPos?: () => void;
  onPricing?: () => void;
  onClosingDiscount?: () => void;
  onNotifications: () => void;
  onHelp: () => void;
  onSignOut: () => void;
}

function Metric({ icon, value, label }: { icon: IconName; value: number; label: string }) {
  const t = useTheme();
  const c = t.colors;
  return (
    <View testID="metric" accessible accessibilityLabel={`${value} ${label}`} style={[styles.metric, { backgroundColor: c.primaryContainer, borderRadius: t.radius.lg, padding: t.space.md, gap: t.space.sm }]}>
      <View style={[styles.row, { gap: t.space.sm }]}>
        <View style={[styles.miniPlate, { backgroundColor: c.iconPlate, borderRadius: t.radius.sm }]}>
          <Icon name={icon} color={c.primary} size={t.size.iconSm} />
        </View>
        <Text style={[t.type.headlineSmall, { color: c.onPrimaryContainer }]}>{value}</Text>
      </View>
      <Text style={[t.type.bodyMedium, { color: c.onPrimaryContainer }]}>{label}</Text>
    </View>
  );
}

/** Профіль касира (хто я, підсумок за сьогодні, тема, сповіщення, допомога, вихід) або «Налаштування» адміністратора. */
export function ProfileScreen({ variant = 'cashier', login, service, posService, fiscalService, staffService, onStaff, onPos, onFiscal, onPricing, onClosingDiscount, onNotifications, onHelp, onSignOut }: Props) {
  const [signOutAsk, setSignOutAsk] = useState(false);
  const isAdmin = variant === 'admin';
  const t = useTheme();
  const c = t.colors;
  const bottomInset = useBottomNavInset();
  const [load, setLoad] = useState<Load>({ state: 'loading' });
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let alive = true;
    Promise.all([
      service.me(login),
      isAdmin ? null : service.today(),
      isAdmin && posService ? posStatus(posService) : null,
      isAdmin && staffService ? staffService.list().then(staffSummary) : null,
      isAdmin && fiscalService ? fiscalStatus(fiscalService) : null,
    ]).then(
      ([me, today, pos, staff, fiscal]) => alive && setLoad({ state: 'ready', me, today, pos, fiscal, staff }),
      () => alive && setLoad({ state: 'error' }),
    );
    return () => {
      alive = false;
    };
  }, [service, posService, fiscalService, staffService, isAdmin, login, reloadKey]);

  const card = { backgroundColor: c.card, borderRadius: t.radius.card };
  const themes: { value: ThemePreference; label: string }[] = [
    { value: 'light', label: 'Світла' },
    { value: 'dark', label: 'Темна' },
    { value: 'system', label: 'Як у системі' },
  ];

  let top: React.ReactNode;
  if (load.state === 'loading') {
    top = (
      <View style={[card, styles.center, { padding: t.space.xl }]}>
        <ActivityIndicator color={c.primary} />
      </View>
    );
  } else if (load.state === 'error') {
    top = (
      <View style={[card, { padding: t.space.md, gap: t.space.md }]}>
        <View style={[styles.row, { gap: t.space.md }]}>
          <Icon name="cloud_off" color={c.onSurfaceVariant} />
          <Text style={[t.type.bodyLarge, styles.flex, { color: c.onSurface }]}>Не вдалося завантажити профіль</Text>
        </View>
        <AppButton
          variant="tonal"
          size="medium"
          label="Спробувати ще раз"
          onPress={() => {
            setLoad({ state: 'loading' });
            setReloadKey((k) => k + 1);
          }}
        />
      </View>
    );
  } else {
    const { me, today, pos, fiscal, staff } = load;
    top = (
      <>
        <View style={[card, styles.row, { padding: t.space.md, gap: t.space.lg }]}>
          <View style={[styles.avatar, { backgroundColor: c.primaryContainer, borderRadius: t.radius.full }]}>
            <Text style={[t.type.titleMedium, { color: c.onPrimaryContainer }]}>{initials(me.staff.display_name)}</Text>
          </View>
          <View style={[styles.flex, { gap: t.space.xs }]}>
            <Text style={[t.type.titleLarge, { color: c.onSurface }]}>{me.staff.display_name}</Text>
            {/* Довга назва закладу переходить під мітку ролі й переноситься, а не обрізається (рішення Марії 2026-12-29). */}
            <View style={[styles.row, styles.wrap, { gap: t.space.sm }]}>
              <View style={[styles.chip, { backgroundColor: c.primaryContainer, borderRadius: t.radius.full }]}>
                <Text style={[t.type.labelMedium, { color: c.onPrimaryContainer }]}>{ROLE_LABEL[me.staff.role]}</Text>
              </View>
              <View style={[styles.row, styles.shrink, { gap: t.space.sm }]}>
                {me.venue.photo !== null ? <Image source={imageSource(me.venue.photo)} style={[styles.venuePhoto, { borderRadius: t.radius.full }]} aria-hidden /> : null}
                <Text style={[t.type.bodySmall, styles.shrink, { color: c.onSurfaceVariant }]}>{me.venue.name}</Text>
              </View>
            </View>
          </View>
        </View>
        {today ? (
        <View style={[card, { padding: t.space.md, gap: t.space.md }]}>
          <Text accessibilityRole="header" style={[t.type.titleSmall, { color: c.onSurface }]}>Сьогодні</Text>
          {/* Картки показників однакової висоти: ряд розтягує обидві до вищої (зауваження Марії, 2026-12-10). */}
          <View testID="metrics-row" style={[styles.metrics, { gap: t.space.sm }]}>
            <Metric icon="sell" value={today.published_lots} label={`${plural(today.published_lots, ['лот', 'лоти', 'лотів'])} опубліковано`} />
            <Metric icon="check_circle" value={today.redeemed_orders} label={`${plural(today.redeemed_orders, ['замовлення', 'замовлення', 'замовлень'])} видано`} />
          </View>
        </View>
        ) : null}
        {isAdmin ? (
          <View style={[card, { paddingVertical: t.space.xs }]}>
            {staff ? (
              <>
                <SettingsRow icon="badge" title="Персонал" subtitle={staff} onPress={onStaff} />
                <SettingsDivider />
              </>
            ) : null}
            {pos ? (
              <>
                <SettingsRow icon="calculate" title="Каса" subtitle={pos.connected ? `${pos.provider} · підключено` : 'Не підключено'} onPress={onPos} />
                <SettingsDivider />
              </>
            ) : null}
            {fiscal ? (
              <>
                <SettingsRow icon="receipt_long" title="Фіскальні чеки" subtitle={fiscal.connected ? 'Каса Checkbox підключена' : 'Не підключено'} onPress={onFiscal} />
                <SettingsDivider />
              </>
            ) : null}
            <SettingsRow icon="sell" title="Ціни лотів" subtitle="Знижка й мінімальна націнка" onPress={onPricing} />
            <SettingsDivider />
            <SettingsRow icon="schedule" title="Знижка до закриття" subtitle="Ціна знижується ввечері" onPress={onClosingDiscount} />
          </View>
        ) : null}
      </>
    );
  }

  return (
    <SafeAreaView edges={['top']} style={[styles.flex, { backgroundColor: c.screen }]}>
      <ScreenHeader title={isAdmin ? 'Налаштування' : 'Профіль'} />
      <ScrollView contentContainerStyle={{ paddingHorizontal: t.space.lg, paddingBottom: bottomInset, gap: t.space.md }}>
        {top}
        <View style={[card, { paddingVertical: t.space.xs }]}>
          <View style={{ paddingHorizontal: t.space.lg, paddingVertical: t.space.md, gap: t.space.md }}>
            <View style={[styles.row, { gap: t.space.md }]}>
              <View style={[styles.plate, { backgroundColor: c.primaryContainer, borderRadius: t.radius.plate }]}>
                <Icon name="dark_mode" color={c.primary} size={t.size.iconSm} />
              </View>
              <Text style={[t.type.bodyLarge, { color: c.onSurface }]}>Тема</Text>
            </View>
            <SegmentTabs items={themes} value={t.preference} onChange={t.setPreference} />
          </View>
          <SettingsDivider />
          <SettingsRow icon="notifications" title="Сповіщення" subtitle={isAdmin ? 'Замовлення, чернетки й помилки каси' : 'Нові замовлення й готові чернетки'} onPress={onNotifications} />
          <SettingsDivider />
          <SettingsRow icon="help" title="Допомога" subtitle={isAdmin ? undefined : 'Як публікувати лоти й видавати замовлення'} onPress={onHelp} />
        </View>
        <View style={[card, { paddingVertical: t.space.xs }]}>
          <SettingsRow icon="logout" title="Вийти" tone="error" onPress={() => setSignOutAsk(true)} />
        </View>
        <Text style={[t.type.bodySmall, styles.version, { color: c.onSurfaceVariant }]}>Версія {VERSION} · F2</Text>
      </ScrollView>
      {/* П21: за спільним прилавком випадковий вихід коштує повторного введення пароля — спершу питаємо. */}
      <ConfirmDialog
        testID="sign-out-dialog"
        visible={signOutAsk}
        icon="logout"
        title="Вийти з облікового запису?"
        text="Щоб увійти знову, знадобляться логін і пароль."
        confirmLabel="Вийти"
        onConfirm={() => {
          setSignOutAsk(false);
          onSignOut();
        }}
        onCancel={() => setSignOutAsk(false)}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  wrap: { flexWrap: 'wrap' },
  shrink: { flexShrink: 1 },
  row: { flexDirection: 'row', alignItems: 'center' },
  center: { alignItems: 'center', justifyContent: 'center' },
  avatar: { width: size.thumb, height: size.thumb, alignItems: 'center', justifyContent: 'center' },
  chip: { paddingHorizontal: space.sm, paddingVertical: 2 },
  venuePhoto: { width: size.iconSm, height: size.iconSm },
  metrics: { flexDirection: 'row', alignItems: 'stretch' },
  metric: { flex: 1 },
  miniPlate: { width: size.plateSm, height: size.plateSm, alignItems: 'center', justifyContent: 'center' },
  plate: { width: size.plate, height: size.plate, alignItems: 'center', justifyContent: 'center' },
  version: { textAlign: 'center' },
});
