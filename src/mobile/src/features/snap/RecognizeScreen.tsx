import { useEffect, useState } from 'react';
import { Image, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Icon, type IconName } from '../../components/icons/Icon';
import { AppButton, TopBar } from '../../components/ui';
import { imageSource } from '../../data/format';
import { isFinished, type RecognitionErrorCode, type RecognitionJobStatus, type RecognitionService } from '../../data/recognition';
import { useTheme } from '../../theme';

type Step = { icon: IconName; label: string; state: 'done' | 'now' | 'next' };

const stepsFor = (status: RecognitionJobStatus | 'uploading'): Step[] => {
  const order = status === 'uploading' || status === 'queued' ? 0 : status === 'processing' ? 1 : 2;
  const labels: [IconName, string][] = [['check_circle', 'Фото завантажено'], ['search', 'Шукаємо страви'], ['sell', 'Готуємо чернетки']];
  return labels.map(([icon, label], i) => ({ icon, label, state: i < order + 1 ? (i === order ? 'now' : 'done') : 'next' }));
};

/** Розпізнавання: фото вітрини, хід обробки. Обробка йде у фоні (черга BullMQ) — екран лише опитує стан завдання. */
export function RecognizeScreen({ jobId, service, pollMs = 1500, onResult, onFailed, onBack }: {
  jobId: string;
  service: RecognitionService;
  pollMs?: number;
  onResult: (jobId: string) => void;
  onFailed: (code: RecognitionErrorCode | 'NETWORK') => void;
  onBack: () => void;
}) {
  const t = useTheme();
  const c = t.colors;
  const [status, setStatus] = useState<RecognitionJobStatus>('queued');
  const photo = service.photoOf(jobId);

  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const poll = async () => {
      try {
        const job = await service.getJob(jobId);
        if (!alive) return;
        setStatus(job.status);
        if (isFinished(job.status)) {
          if (job.status === 'failed') onFailed(job.error_code ?? 'RETRIES_EXHAUSTED');
          else onResult(jobId);
          return;
        }
        timer = setTimeout(poll, pollMs);
      } catch {
        if (alive) onFailed('NETWORK');
      }
    };
    void poll();
    return () => {
      alive = false;
      if (timer) clearTimeout(timer);
    };
  }, [jobId, service, pollMs, onResult, onFailed]);

  const progress = status === 'queued' ? 0.25 : status === 'processing' ? 0.6 : 1;

  return (
    <SafeAreaView style={[styles.flex, { backgroundColor: c.screen }]}>
      <TopBar title="Фото вітрини" onClose={onBack} />
      {/* Розкладка — за кадром Figma «09 Розпізнаємо фото»: фото, картка ходу (заголовок, смуга, кроки рядком), пояснення. */}
      <ScrollView style={styles.flex} contentContainerStyle={{ paddingHorizontal: t.space.lg, paddingBottom: t.space.lg, gap: t.space.md }}>
        <View style={[styles.photo, { borderRadius: t.radius.photo, backgroundColor: c.surfaceVariant, padding: t.space.md }]}>
          {photo ? <Image source={imageSource(photo)} style={StyleSheet.absoluteFill} resizeMode="cover" /> : null}
          <View style={[styles.tag, { backgroundColor: c.card, borderRadius: t.radius.full, gap: t.size.tagGap, paddingVertical: t.size.tagPadY, paddingLeft: t.size.tagPadLeft, paddingRight: t.size.tagPadRight }]}>
            <Icon name="bolt" color={c.primary} size={t.size.iconSm} />
            <Text style={[t.type.labelLarge, { color: c.onSurface }]}>Snap & Sell</Text>
          </View>
        </View>
        <View testID="recognize-progress" style={{ backgroundColor: c.card, borderRadius: t.radius.card, padding: t.space.md, gap: t.space.md }}>
          <Text accessibilityLiveRegion="polite" style={[t.type.titleMedium, { color: c.onSurface }]}>Розпізнаємо позиції…</Text>
          <View
            accessible
            accessibilityRole="progressbar"
            accessibilityLabel="Хід розпізнавання"
            accessibilityValue={{ min: 0, max: 100, now: Math.round(progress * 100) }}
            style={[styles.track, { backgroundColor: c.primaryContainer, borderRadius: t.radius.full }]}
          >
            <View style={[styles.bar, { width: `${progress * 100}%`, backgroundColor: c.primary, borderRadius: t.radius.full }]} />
          </View>
          <View testID="recognize-steps" style={[styles.steps, { gap: t.space.sm }]}>
            {stepsFor(status).map((s) => (
              <View
                key={s.label}
                style={[styles.step, { gap: t.size.tagGap, padding: t.size.tagPadY, paddingRight: t.size.tagPadLeft, borderRadius: t.radius.full, backgroundColor: s.state === 'now' ? c.primaryContainer : s.state === 'done' ? c.surfaceVariant : 'transparent', borderColor: c.outlineVariant, borderWidth: s.state === 'next' ? 1 : 0 }]}
              >
                <Icon name={s.icon} color={s.state === 'next' ? c.onSurfaceVariant : s.state === 'now' ? c.onPrimaryContainer : c.primary} size={t.size.iconChip} />
                <Text style={[t.type.labelMedium, { color: s.state === 'next' ? c.onSurfaceVariant : c.onSurface }]}>{s.label}</Text>
              </View>
            ))}
          </View>
        </View>
        <Text style={[t.type.bodyMedium, { color: c.onSurfaceVariant }]}>Можна не чекати: чернетки зʼявляться у вкладці «Чернетки».</Text>
      </ScrollView>
      <View style={{ paddingHorizontal: t.space.lg, paddingTop: t.space.md, paddingBottom: t.space.lg }}>
        <AppButton variant="tonal" label="Повернутися до лотів" onPress={onBack} />
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  photo: { height: 260, overflow: 'hidden' },
  tag: { flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start' },
  track: { height: 4, overflow: 'hidden' },
  bar: { height: '100%' },
  // Кроки — рядком із переносом (як у Figma), а не стовпчиком.
  steps: { flexDirection: 'row', flexWrap: 'wrap' },
  step: { flexDirection: 'row', alignItems: 'center' },
});
