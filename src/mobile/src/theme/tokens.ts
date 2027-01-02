import raw from './tokens.json';

export type Scheme = 'light' | 'dark';
export type ColorName = keyof typeof raw.color.light;
export type ColorTokens = Record<ColorName, string>;

export const colors: Record<Scheme, ColorTokens> = raw.color;
export const space = raw.space;
/** Заокруглення: з Figma, доповнені точними значеннями компонентів, яких немає серед змінних Figma. */
export const radius = {
  ...raw.radius,
  /** Фото страв в ілюстрації порожнього стану. */
  emptyPhoto: 18,
};
/**
 * Розміри: з Figma (`touchMin`, `buttonHeight`, `thumb`, `navHeight`) і доповнені тут розмірами компонентів
 * дизайн-системи, яких немає серед змінних Figma (іконки, мініатюри, плашки, кнопка камери).
 */
export const size = {
  ...raw.size,
  /*
   * Іконки — лише 4 розміри (рішення Марії 2026-12-24): iconChip 14 · iconSm 20 · icon 24 · iconLg 32.
   */
  /** Іконка в кнопці, плашці, фільтрі, фірмовій капсулі «Snap & Sell» (висота 32). */
  iconSm: 20,
  /** Звичайна іконка: навігація, шапка, поля, рядки. */
  icon: 24,
  /** Велика: порожній стан, заглушка камери, фото закладу без фото. */
  iconLg: 32,
  /** Плашка під іконкою на кольоровій плашці (32–36). */
  plate: 36,
  plateSm: 32,
  /** Плашка іконки в картці-поясненні «Код під QR-кодом». */
  plateLg: 44,
  /** Плашка іконки у вікні підтвердження (Figma «Діалоги · порівняння»). */
  plateXl: 48,
  /** Мітка-капсула з іконкою (Figma): відступи 6 зверху й знизу, 10 ліворуч, 14 праворуч, між іконкою й текстом 6. */
  tagPadY: 6,
  tagPadLeft: 10,
  tagPadRight: 14,
  tagGap: 6,
  /** Компонент «Мітка» (статус: «Лишився останній», «Вікно минуло», «Очікує видачі»): відступи 2 зверху й знизу, 8 ліворуч, 10 праворуч; іконка 14. */
  tagChipPadY: 2,
  tagChipPadLeft: 8,
  tagChipPadRight: 10,
  /** Іконка в «Мітці», малих капсулах (висота до 28) і галочках у кружечку 24. */
  iconChip: 14,
  /** Велика мініатюра (лот, позиція меню). */
  thumbLg: 64,
  /** Коло порожнього стану. */
  emptyCircle: 72,
  /** Внутрішній відступ нижньої навігації. */
  navPad: 6,
  /** Ширина навігації: касир (3 пункти) і адміністратор (5 пунктів). */
  navNarrow: 264,
  navWide: 388,
  /** Лічильник на пункті навігації — Material 3 Badge (large): висота й мінімальна ширина 16, відступи 4. */
  badge: 16,
  badgePadX: 4,
};
/** Непрозорість натиснутої картки списку. */
export const opacity = { pressed: 0.85 };

/**
 * Затемнення під діалогами (рішення Марії 2026-12-30): змінна Figma `color/scrim` (чорний) з прозорістю 32 %.
 * Figma не бере прозорість зі змінної, тож 32 % задано на шарі затемнення — тут так само окремим числом.
 */
export const scrimOpacity = 0.32;
export const fontFamily = raw.font.weights;

/** Тінь «F2/Тінь мʼяка» (y 8, розмиття 28, 8 %) — навігація, сповіщення, кнопка камери. */
export const shadow = {
  soft: {
    shadowColor: '#0A2826',
    shadowOpacity: 0.08,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 8 },
    elevation: 6,
  },
} as const;

type Weight = keyof typeof raw.font.weights;
type TypeName = keyof typeof raw.type;

export interface TypeStyle {
  fontFamily: string;
  fontSize: number;
  lineHeight: number;
  letterSpacing: number;
}

const toStyle = ([fontSize, lineHeight, weight, letterSpacing]: (string | number)[]): TypeStyle => ({
  fontFamily: fontFamily[weight as Weight],
  fontSize: Number(fontSize),
  lineHeight: Number(lineHeight),
  letterSpacing: Number(letterSpacing),
});

export const typeScale = Object.fromEntries(
  Object.entries(raw.type).map(([name, value]) => [name, toStyle(value)]),
) as Record<TypeName, TypeStyle>;

export type TypeScaleName = TypeName;
