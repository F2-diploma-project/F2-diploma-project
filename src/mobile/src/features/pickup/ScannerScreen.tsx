import { CameraView, useCameraPermissions } from 'expo-camera';
import { StatusBar } from 'expo-status-bar';
import { useRef, useState } from 'react';
import { Linking, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Icon } from '../../components/icons/Icon';
import { useBottomNavInset } from '../../components/ui/BottomNav';
import { AppButton, Banner, EmptyState, ScreenHeader } from '../../components/ui';
import type { PickupRef } from '../../data/pickup';
import { opacity, useTheme } from '../../theme';
import { withAlpha } from '../../theme/paperTheme';
import { AttentionList } from '../offline/AttentionList';
import { ConnectionBanner } from '../offline/ConnectionBanner';

/** Вміст QR-коду замовлення — токен base64url від 256 біт (`QrToken` в API). */
const QR_TOKEN = /^[A-Za-z0-9_-]{43}$/;
const NOT_ORDER_QR = 'Це не QR-код замовлення. Попросіть покупця відкрити замовлення в застосунку.';

interface Props {
  /** Екран видно (вкладка активна): лише тоді вмикаємо камеру. */
  active: boolean;
  onScanned: (ref: PickupRef) => void;
  onManual: () => void;
  /** Лише режим розробки: тестовий QR для перевірки без камери (веб-перегляд, симулятор). */
  devToken?: string;
  /** Кнопка «Очікують видачі · N» на камері: відкриває окремий екран зі списком (рішення Марії, 2026-12-15). */
  pending?: { count: number; onOpen: () => void };
}

/** Вкладка «Видача»: сканер QR-коду замовлення або перехід до введення коду вручну. */
export function ScannerScreen({ active, onScanned, onManual, devToken, pending }: Props) {
  const t = useTheme();
  const c = t.colors;
  const bottomInset = useBottomNavInset();
  const [permission, requestPermission] = useCameraPermissions();
  const [torch, setTorch] = useState(false);
  const [hint, setHint] = useState<string | null>(null);
  // Камера повідомляє про той самий код багато разів на секунду — передаємо лише перший.
  const handled = useRef(false);

  const handle = (data: string) => {
    if (handled.current) return;
    if (!QR_TOKEN.test(data)) {
      setHint(NOT_ORDER_QR);
      return;
    }
    handled.current = true;
    setHint(null);
    onScanned({ token: data });
    // Після повернення на вкладку можна сканувати наступне замовлення.
    setTimeout(() => {
      handled.current = false;
    }, 1500);
  };

  const manualButton = (variant: 'tonal' | 'outlined') => <AppButton variant={variant} icon="keyboard" label="Ввести код вручну" onPress={onManual} />;

  const devButton = (color?: string) =>
    __DEV__ && devToken ? <AppButton variant="text" size="medium" color={color} label="Тестовий QR (розробка)" onPress={() => handle(devToken)} /> : null;

  const pendingLabel = pending && pending.count > 0 ? `Очікують видачі · ${pending.count}` : 'Очікують видачі';
  const pendingA11y = pending && pending.count > 0 ? `Очікують видачі: ${pending.count}` : 'Очікують видачі';

  if (!permission?.granted) {
    return (
      <SafeAreaView edges={['top']} style={[styles.flex, { backgroundColor: c.screen }]}>
        <ScreenHeader title="Видача" />
        <ConnectionBanner />
        {/* Прокрутка: картки «Потребують уваги» не мають налазити на пояснення під ними. */}
        <ScrollView contentContainerStyle={styles.grow}>
          <AttentionList />
          <View style={[styles.centerGrow, { paddingHorizontal: t.space.lg, paddingBottom: bottomInset }]}>
            <EmptyState
              icon="no_photography"
              title="Немає доступу до камери"
              text="Щоб сканувати QR-коди, дозвольте застосунку користуватися камерою в налаштуваннях телефона."
              actions={
                <>
                  <AppButton label={permission?.canAskAgain ? 'Дозволити камеру' : 'Відкрити налаштування'} onPress={() => (permission?.canAskAgain ? requestPermission() : Linking.openSettings())} />
                  {manualButton('outlined')}
                  {pending ? <AppButton variant="text" icon="shopping_bag" label={pendingLabel} accessibilityLabel={pendingA11y} onPress={pending.onOpen} /> : null}
                  {devButton()}
                </>
              }
            />
          </View>
        </ScrollView>
      </SafeAreaView>
    );
  }

  return (
    <View style={[styles.flex, { backgroundColor: c.cameraBg }]}>
      {active ? <StatusBar style="light" /> : null}
      {active ? (
        <CameraView
          style={StyleSheet.absoluteFill}
          facing="back"
          enableTorch={torch}
          barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
          onBarcodeScanned={({ data }) => handle(data)}
        />
      ) : null}
      <SafeAreaView edges={['top']} style={[styles.top, { paddingHorizontal: t.space.lg, paddingTop: t.space.sm }]}>
        <Text accessibilityRole="header" style={[t.type.headlineMedium, styles.flex, { color: c.cameraOnBg }]}>Видача</Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={torch ? 'Вимкнути ліхтарик' : 'Увімкнути ліхтарик'}
          onPress={() => setTorch((v) => !v)}
          style={({ pressed }) => [styles.round, { width: t.size.touchMin, height: t.size.touchMin, borderRadius: t.radius.full, backgroundColor: withAlpha(c.cameraOnBg, 0.12), opacity: pressed ? opacity.pressed : 1 }]}
        >
          <Icon name={torch ? 'flashlight_off' : 'flashlight_on'} color={c.cameraOnBg} />
        </Pressable>
      </SafeAreaView>
      <ConnectionBanner />
      {/* Кілька записів «Потребують уваги» прокручуються й не витісняють сканер. */}
      <ScrollView style={styles.attention}>
        <AttentionList />
      </ScrollView>

      <View style={[styles.center, { gap: t.space.lg, paddingHorizontal: t.space.xl }]}>
        <View style={[styles.tag, { backgroundColor: c.cameraOnBg, borderRadius: t.radius.full, gap: t.space.xs }]}>
          <Icon name="qr_code_scanner" color={c.primary} size={t.size.iconSm} />
          <Text style={[t.type.labelLarge, { color: c.cameraBg }]}>Видача замовлень</Text>
        </View>
        <View testID="scanner-frame" style={styles.frame}>
          {(['tl', 'tr', 'bl', 'br'] as const).map((k) => (
            <View key={k} style={[styles.corner, styles[k], { borderColor: c.cameraOnBg, [RADIUS_KEY[k]]: t.radius.lg }]} />
          ))}
        </View>
        <Text style={[t.type.bodyLarge, styles.text, { color: c.cameraOnBg }]}>Наведіть камеру на QR-код замовлення в телефоні покупця</Text>
        {hint ? (
          <View style={styles.hint}>
            <Banner kind="error" icon="error" text={hint} />
          </View>
        ) : null}
        {pending ? (
          <Pressable
            onPress={pending.onOpen}
            accessibilityRole="button"
            accessibilityLabel={pendingA11y}
            style={[styles.tag, styles.pendingChip, { backgroundColor: c.cameraOnBg, borderRadius: t.radius.full, gap: t.size.tagGap, minHeight: t.size.touchMin }]}
          >
            <Icon name="shopping_bag" color={c.primary} size={t.size.iconSm} />
            <Text style={[t.type.labelLarge, { color: c.cameraBg }]}>{pendingLabel}</Text>
            <Icon name="chevron_right" color={c.cameraBg} size={t.size.iconSm} />
          </Pressable>
        ) : null}
        {devButton(c.cameraOnBg)}
      </View>

      <View style={{ paddingHorizontal: t.space.lg, paddingBottom: bottomInset }}>{manualButton('tonal')}</View>
    </View>
  );
}

const CORNER = 36;
const RADIUS_KEY = { tl: 'borderTopLeftRadius', tr: 'borderTopRightRadius', bl: 'borderBottomLeftRadius', br: 'borderBottomRightRadius' } as const;
const styles = StyleSheet.create({
  flex: { flex: 1 },
  top: { flexDirection: 'row', alignItems: 'center' },
  round: { alignItems: 'center', justifyContent: 'center' },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  grow: { flexGrow: 1 },
  attention: { flexGrow: 0, maxHeight: '40%' },
  centerGrow: { flexGrow: 1, flexShrink: 0, alignItems: 'center', justifyContent: 'center' },
  tag: { flexDirection: 'row', alignItems: 'center', paddingVertical: 6, paddingLeft: 10, paddingRight: 14 },
  // Кнопка «Очікують видачі · N» (макет «26», відступи Марії 2026-12-18).
  pendingChip: { paddingLeft: 22, paddingRight: 16 },
  frame: { width: 260, height: 260 },
  corner: { position: 'absolute', width: CORNER, height: CORNER, borderWidth: 0 },
  tl: { top: 0, left: 0, borderTopWidth: 4, borderLeftWidth: 4 },
  tr: { top: 0, right: 0, borderTopWidth: 4, borderRightWidth: 4 },
  bl: { bottom: 0, left: 0, borderBottomWidth: 4, borderLeftWidth: 4 },
  br: { bottom: 0, right: 0, borderBottomWidth: 4, borderRightWidth: 4 },
  text: { textAlign: 'center' },
  hint: { alignSelf: 'stretch' },
});
