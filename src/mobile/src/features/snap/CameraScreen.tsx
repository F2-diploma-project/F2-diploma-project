import { CameraView, useCameraPermissions } from 'expo-camera';
import * as ImagePicker from 'expo-image-picker';
import { StatusBar } from 'expo-status-bar';
import { useRef, useState } from 'react';
import { Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { ActivityIndicator, IconButton } from 'react-native-paper';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Icon, type IconName } from '../../components/icons/Icon';
import { AppButton } from '../../components/ui';
import { checkImage, IMAGE_PROBLEM_TEXT, type PickedImage } from '../../data/recognition';
import { size, useTheme } from '../../theme';

const TOO_MANY_TEXT = 'Забагато спроб. Зачекайте хвилину й спробуйте ще раз.';

const SAMPLE_SHOWCASE: number = require('../../../assets/photos/croissant_b.jpg');

/** Кнопка-іконка дизайн-системи (M3 «Icon button», зона 48) на темному тлі камери. */
function RoundButton({ icon, label, onPress, color }: { icon: IconName; label: string; onPress: () => void; color: string }) {
  return <IconButton accessibilityLabel={label} onPress={onPress} size={size.icon} style={styles.round} icon={() => <Icon name={icon} color={color} />} />;
}

/** Екран камери Snap & Sell: знімок вітрини або фото з галереї (з перевіркою типу й розміру). */
export function CameraScreen({ onPhoto, onClose }: { onPhoto: (image: PickedImage) => void | Promise<void>; onClose: () => void }) {
  const t = useTheme();
  const c = t.colors;
  const camera = useRef<CameraView>(null);
  const [permission, requestPermission] = useCameraPermissions();
  const [torch, setTorch] = useState(false);
  const [busy, setBusy] = useState(false);
  const [sending, setSending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const accept = async (image: PickedImage) => {
    const issue = checkImage(image);
    if (issue) {
      setProblem(IMAGE_PROBLEM_TEXT[issue]);
      return;
    }
    setProblem(null);
    setSending(true);
    try {
      await onPhoto(image);
    } catch (e) {
      // Той самий текст, що й на екрані входу (LoginScreen).
      if (typeof e === 'object' && e !== null && 'code' in e && e.code === 'TOO_MANY_REQUESTS') setProblem(TOO_MANY_TEXT);
      else throw e;
    } finally {
      setSending(false);
    }
  };

  const shoot = async () => {
    if (!camera.current || busy || sending) return;
    setBusy(true);
    try {
      const shot = await camera.current.takePictureAsync({ quality: 0.7 });
      // Камера застосунку завжди дає JPEG.
      if (shot) await accept({ uri: shot.uri, mimeType: 'image/jpeg', fileSize: null });
    } finally {
      setBusy(false);
    }
  };

  const pick = async () => {
    const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.7 });
    if (result.canceled || !result.assets?.length) return;
    const a = result.assets[0];
    await accept({ uri: a.uri, mimeType: a.mimeType ?? null, fileSize: a.fileSize ?? null });
  };

  const granted = Boolean(permission?.granted);

  return (
    <View style={[styles.flex, { backgroundColor: c.cameraBg }]}>
      <StatusBar style="light" />
      <SafeAreaView edges={['top']} style={[styles.top, { padding: t.space.sm }]}>
        <Text accessibilityRole="header" style={[t.type.titleLarge, styles.title, { color: c.cameraOnBg, paddingLeft: t.space.sm }]}>Фото вітрини</Text>
        {granted ? <RoundButton icon={torch ? 'flashlight_off' : 'flashlight_on'} label={torch ? 'Вимкнути ліхтарик' : 'Увімкнути ліхтарик'} onPress={() => setTorch((v) => !v)} color={c.cameraOnBg} /> : null}
        <RoundButton icon="close" label="Закрити камеру" onPress={onClose} color={c.cameraOnBg} />
      </SafeAreaView>

      <View style={[styles.viewfinder, { paddingHorizontal: t.space.xl, gap: t.space.lg }]}>
        {granted ? (
          <>
            <CameraView ref={camera} style={StyleSheet.absoluteFill} facing="back" enableTorch={torch} />
            <View style={[styles.tag, { backgroundColor: c.cameraOnBg, borderRadius: t.radius.full, gap: t.size.tagGap }]}>
              <Icon name="bolt" color={c.primary} size={t.size.iconTag} />
              <Text style={[t.type.labelLarge, { color: c.cameraBg }]}>Snap & Sell · фото вітрини</Text>
            </View>
            <Text style={[t.type.bodyLarge, styles.center, { color: c.cameraOnBg }]}>Наведіть камеру на вітрину або тацю так, щоб було видно всі позиції</Text>
          </>
        ) : (
          <>
            <Icon name="no_photography" color={c.cameraOnBg} size={t.size.iconXl} />
            <Text accessibilityRole="header" style={[t.type.titleLarge, styles.center, { color: c.cameraOnBg }]}>Немає доступу до камери</Text>
            <Text style={[t.type.bodyMedium, styles.center, { color: c.cameraOnBg }]}>Дозвольте застосунку користуватися камерою або виберіть готове фото з галереї.</Text>
            <AppButton variant="tonal" size="medium" label={permission?.canAskAgain ? 'Дозволити камеру' : 'Відкрити налаштування'} onPress={() => (permission?.canAskAgain ? requestPermission() : Linking.openSettings())} />
          </>
        )}
        {__DEV__ ? (
          // Лише в режимі розробки: дає перевірити потік без камери (веб-перегляд, симулятор).
          <AppButton variant="text" size="medium" color={c.cameraOnBg} label="Тестове фото вітрини (розробка)" onPress={() => void accept({ uri: SAMPLE_SHOWCASE, mimeType: 'image/jpeg', fileSize: null })} />
        ) : null}
        {sending ? (
          <View style={[styles.sending, { backgroundColor: c.cameraOnBg, borderRadius: t.radius.full, gap: t.space.sm, paddingVertical: t.space.sm, paddingHorizontal: t.space.lg }]}>
            <ActivityIndicator size="small" color={c.primary} />
            <Text style={[t.type.labelLarge, { color: c.cameraBg }]}>Надсилаємо фото…</Text>
          </View>
        ) : null}
        {problem ? (
          <View accessibilityRole="alert" style={[styles.problem, { backgroundColor: c.errorContainer, borderRadius: t.radius.lg, gap: t.space.sm, padding: t.space.md }]}>
            <Icon name="error" color={c.onErrorContainer} size={t.size.iconSm} />
            <Text style={[t.type.bodyMedium, styles.flexText, { color: c.onErrorContainer }]}>{problem}</Text>
          </View>
        ) : null}
      </View>

      <SafeAreaView edges={['bottom']} style={[styles.bottom, { paddingHorizontal: t.space['2xl'], paddingTop: t.space.lg + t.space.xs, paddingBottom: t.space.xl }]}>
        <RoundButton icon="photo_library" label="Вибрати з галереї" onPress={pick} color={c.cameraOnBg} />
        {granted ? (
          <Pressable accessibilityRole="button" accessibilityLabel="Зробити знімок" accessibilityState={{ busy }} onPress={shoot} style={[styles.shutter, { borderColor: c.cameraOnBg }]}>
            <View style={[styles.shutterInner, { backgroundColor: c.cameraOnBg, opacity: busy ? 0.5 : 1 }]} />
          </Pressable>
        ) : (
          <View style={styles.shutterSpace} />
        )}
        <View style={styles.round} />
      </SafeAreaView>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  sending: { flexDirection: 'row', alignItems: 'center' },
  flexText: { flex: 1 },
  top: { flexDirection: 'row', alignItems: 'center', zIndex: 1 },
  title: { flex: 1 },
  round: { width: size.touchMin, height: size.touchMin, margin: 0 },
  viewfinder: { flex: 1, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  tag: { flexDirection: 'row', alignItems: 'center', paddingVertical: size.tagPadY, paddingLeft: size.tagPadLeft, paddingRight: size.tagPadRight },
  center: { textAlign: 'center' },
  problem: { flexDirection: 'row', alignItems: 'center', alignSelf: 'stretch' },
  bottom: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  shutter: { width: 76, height: 76, borderRadius: 38, borderWidth: 4, alignItems: 'center', justifyContent: 'center' },
  shutterInner: { width: 60, height: 60, borderRadius: 30 },
  shutterSpace: { width: 76, height: 76 },
});
