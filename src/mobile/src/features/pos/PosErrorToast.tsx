import { useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Toast } from '../../components/ui';
import type { PosConnection } from '../../data/pos';
import { useTheme } from '../../theme';

/** Скільки висить картка (як «Нове замовлення»). */
/** Як сповіщення «Лоти» (П12, WCAG 2.2.1): сповіщення з дією не зникає, поки його встигають прочитати. */
export const POS_TOAST_MS = 10_000;

type Shown = { id: string; kind: 'failed' | 'warning' };

const TEXT: Record<Shown['kind'], string> = {
  failed: 'Не вдалося імпортувати залишки з каси.',
  warning: 'Імпорт з каси завершився з попередженням.',
};

interface Props {
  /** Останній стан підключення (з опитування); `null` — каса не підключена. */
  connection: PosConnection | null;
  /** Перемикач «Помилки імпорту з каси» у «Сповіщеннях». */
  importErrors: boolean;
  /** Відступ знизу — над навігацією. */
  bottom?: number;
  /** «Відкрити» — екран «Каса»; без нього картка лише зникає сама. */
  onOpen?: () => void;
}

/**
 * Картка про збій чи попередження імпорту з каси (TC-8.7, TC-10.4–10.5): показується один раз на кожен новий
 * `last_failed_run_id` / `last_warning_run_id` — повторне опитування з тим самим запуском картку не повертає.
 */
export function PosErrorToast({ connection, importErrors, bottom = 0, onOpen }: Props) {
  const t = useTheme();
  const seen = useRef(new Set<string>());
  const [shown, setShown] = useState<Shown | null>(null);
  const failedId = connection?.last_failed_run_id ?? null;
  const warningId = connection?.last_warning_run_id ?? null;

  useEffect(() => {
    if (!importErrors) return;
    const next: Shown | null = failedId && !seen.current.has(failedId) ? { id: failedId, kind: 'failed' } : warningId && !seen.current.has(warningId) ? { id: warningId, kind: 'warning' } : null;
    if (!next) return;
    seen.current.add(next.id);
    setShown(next);
  }, [failedId, warningId, importErrors]);

  useEffect(() => {
    if (!shown) return;
    const timer = setTimeout(() => setShown(null), POS_TOAST_MS);
    return () => clearTimeout(timer);
  }, [shown]);

  if (!shown || !importErrors) return null;
  const open = onOpen
    ? () => {
        setShown(null);
        onOpen();
      }
    : undefined;
  return (
    <View testID="pos-error-toast" pointerEvents="box-none" style={[styles.footer, { bottom, paddingHorizontal: t.space.lg }]}>
      <Toast icon={shown.kind === 'failed' ? 'error' : 'warning'} text={TEXT[shown.kind]} actionLabel={open ? 'Відкрити' : undefined} onAction={open} />
    </View>
  );
}

const styles = StyleSheet.create({
  footer: { position: 'absolute', left: 0, right: 0 },
});
