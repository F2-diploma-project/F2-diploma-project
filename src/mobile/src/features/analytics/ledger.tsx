import { Image, StyleSheet, View } from 'react-native';
import { Icon } from '../../components/icons/Icon';
import { addDays, isoDate, weekdayName, type PhotoSource } from '../../data/analytics';
import { imageSource } from '../../data/format';
import { useTheme } from '../../theme';

/** Спільне для екранів обліку залишків: журналу, звіту за зміну й експорту (рішення Марії 2026-12-15). */

export type LedgerPeriod = 'today' | 'yesterday' | 'week' | 'month';

export const LEDGER_PERIODS: { value: LedgerPeriod; label: string }[] = [
  { value: 'today', label: 'Сьогодні' },
  { value: 'week', label: '7 днів' },
  { value: 'month', label: '30 днів' },
];

/** Експорт для бухгалтера ще й за вчора — звіт зазвичай звіряють за минулу зміну (П11 експертної оцінки). */
export const EXPORT_PERIODS: { value: LedgerPeriod; label: string }[] = [
  { value: 'today', label: 'Сьогодні' },
  { value: 'yesterday', label: 'Вчора' },
  { value: 'week', label: '7 днів' },
  { value: 'month', label: '30 днів' },
];

const LENGTH: Record<Exclude<LedgerPeriod, 'yesterday'>, number> = { today: 1, week: 7, month: 30 };

/** Дні періоду, сьогодні включно (вчора — один минулий день). Сьогодні — за часом телефона: заклад і його працівники в одному часовому поясі. */
export function ledgerRange(period: LedgerPeriod, now: Date): { from: string; to: string } {
  const today = isoDate(now);
  if (period === 'yesterday') {
    const day = addDays(today, -1);
    return { from: day, to: day };
  }
  return { from: addDays(today, -LENGTH[period] + 1), to: today };
}

const MONTHS = ['січня', 'лютого', 'березня', 'квітня', 'травня', 'червня', 'липня', 'серпня', 'вересня', 'жовтня', 'листопада', 'грудня'];

const MONTHS_SHORT = ['січ.', 'лют.', 'бер.', 'квіт.', 'трав.', 'черв.', 'лип.', 'серп.', 'вер.', 'жовт.', 'лист.', 'груд.'];

const parts = (date: string) => date.split('-').map(Number);

/** Коротко, де мало місця (підписи графіка, таблиця експорту): «2026-12-21» → «21 груд.». */
export function shortDayMonth(date: string): string {
  const [, m, d] = parts(date);
  return `${d}\u00A0${MONTHS_SHORT[m - 1]}`;
}

/** «2026-12-21» → «21 грудня». */
export function dayMonth(date: string): string {
  const [, m, d] = parts(date);
  return `${d} ${MONTHS[m - 1]}`;
}

/** Проміжок дат: «15–21 грудня», «28 листопада – 4 грудня», один день — «21 грудня». */
export function dateRange(from: string, to: string): string {
  if (from === to) return dayMonth(from);
  const [, mf, df] = parts(from);
  const [, mt] = parts(to);
  return mf === mt ? `${df}–${dayMonth(to)}` : `${dayMonth(from)} – ${dayMonth(to)}`;
}

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Заголовок дня в журналі: «Сьогодні, неділя 21 грудня», «Вчора, субота 20 грудня», «Пʼятниця, 19 грудня». */
export function dayTitle(date: string, today: string): string {
  if (date === today) return `Сьогодні, ${weekdayName(date)} ${dayMonth(date)}`;
  if (date === addDays(today, -1)) return `Вчора, ${weekdayName(date)} ${dayMonth(date)}`;
  return `${capital(weekdayName(date))}, ${dayMonth(date)}`;
}

/** Фото позиції (мініатюра, заокруглення 14); без фото — сіра плашка з іконкою, як у картці лота. */
export function Thumb({ photo, size }: { photo: PhotoSource; size: number }) {
  const t = useTheme();
  return (
    <View style={[styles.thumb, { width: size, height: size, borderRadius: t.radius.thumb, backgroundColor: t.colors.surfaceVariant }]}>
      {photo !== null ? <Image source={imageSource(photo)} style={styles.photo} /> : <Icon name="image" color={t.colors.outline} />}
    </View>
  );
}

const styles = StyleSheet.create({
  thumb: { overflow: 'hidden', alignItems: 'center', justifyContent: 'center' },
  photo: { width: '100%', height: '100%' },
});
