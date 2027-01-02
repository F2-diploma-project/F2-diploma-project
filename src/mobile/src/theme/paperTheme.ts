import { MD3DarkTheme, MD3LightTheme, configureFonts, type MD3Theme } from 'react-native-paper';
import { colors, scrimOpacity, typeScale, type Scheme } from './tokens';

/** Колір `#RRGGBB` з прозорістю — для станів Material 3 (вимкнене = onSurface 12 % / 38 %). */
export function withAlpha(hex: string, alpha: number): string {
  const n = Number.parseInt(hex.slice(1, 7), 16);
  return `rgba(${String((n >> 16) & 255)}, ${String((n >> 8) & 255)}, ${String(n & 255)}, ${String(alpha)})`;
}

/** Тема React Native Paper, заповнена токенами дизайн-системи (Figma). */
export function buildPaperTheme(scheme: Scheme): MD3Theme {
  const base = scheme === 'dark' ? MD3DarkTheme : MD3LightTheme;
  const c = colors[scheme];
  return {
    ...base,
    dark: scheme === 'dark',
    roundness: 4,
    fonts: configureFonts({ config: typeScale }),
    colors: {
      ...base.colors,
      primary: c.primary,
      onPrimary: c.onPrimary,
      primaryContainer: c.primaryContainer,
      onPrimaryContainer: c.onPrimaryContainer,
      secondary: c.secondary,
      onSecondary: c.onSecondary,
      secondaryContainer: c.secondaryContainer,
      onSecondaryContainer: c.onSecondaryContainer,
      tertiary: c.tertiary,
      onTertiary: c.onTertiary,
      tertiaryContainer: c.tertiaryContainer,
      onTertiaryContainer: c.onTertiaryContainer,
      error: c.error,
      onError: c.onError,
      errorContainer: c.errorContainer,
      onErrorContainer: c.onErrorContainer,
      background: c.screen,
      onBackground: c.onBackground,
      surface: c.surface,
      onSurface: c.onSurface,
      surfaceVariant: c.surfaceVariant,
      onSurfaceVariant: c.onSurfaceVariant,
      outline: c.outline,
      outlineVariant: c.outlineVariant,
      inverseSurface: c.inverseSurface,
      inverseOnSurface: c.inverseOnSurface,
      inversePrimary: c.inversePrimary,
      // Затемнення під діалогами — `color/scrim` з прозорістю 32 % (Figma), в обох темах.
      backdrop: withAlpha(c.scrim, scrimOpacity),
      shadow: c.shadow,
      // Стани вимкнених елементів — з нашого onSurface, інакше Paper бере фіолетові базові кольори Material 3.
      surfaceDisabled: withAlpha(c.onSurface, 0.12),
      onSurfaceDisabled: withAlpha(c.onSurface, 0.38),
    },
  };
}
