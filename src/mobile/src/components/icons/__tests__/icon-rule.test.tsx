import fs from 'fs';
import path from 'path';
import { render, screen } from '@testing-library/react-native';
import { ThemeProvider } from '../../../theme';
import { size } from '../../../theme/tokens';
import { ICON_PATHS } from '../paths';
import { VenuePhoto } from '../../../features/operator/VenueParts';
import { SelectRow } from '../../ui/SelectRow';

jest.mock('react-native/Libraries/Utilities/useColorScheme', () => ({ __esModule: true, default: () => 'light' }));

/** Правило іконок (рішення Марії 2026-12-24): лише контурні Material Symbols і 4 розміри — 14 · 20 · 24 · 32. */
describe('Правило іконок: контурні, 4 розміри', () => {
  it('серед токенів лише 4 розміри іконок: 14, 20, 24, 32', () => {
    const iconSizes = Object.entries(size).filter(([k]) => /^icon/.test(k)).map(([, v]) => v);
    expect([...new Set(iconSizes)].sort((a, b) => a - b)).toEqual([14, 20, 24, 32]);
  });

  it('масивні гліфи замінено контурними: Аналітика, Каса, Продано, Персонал', () => {
    for (const filled of ['bar_chart', 'point_of_sale', 'payments', 'group']) expect(ICON_PATHS).not.toHaveProperty(filled);
    for (const outline of ['insert_chart', 'calculate', 'paid', 'badge']) expect(ICON_PATHS).toHaveProperty(outline);
  });

  it('у коді немає «сирих» розмірів іконок — лише токени', () => {
    const root = path.resolve(__dirname, '../../..');
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) { if (e.name !== '__tests__') walk(p); } else if (p.endsWith('.tsx')) files.push(p);
      }
    };
    walk(root);
    const bad: string[] = [];
    for (const f of files) {
      const src = fs.readFileSync(f, 'utf8');
      for (const m of src.matchAll(/<Icon\b[^>]*?size=\{([^}]*)\}/gs)) {
        const expr = m[1].trim();
        if (/\d|\/|iconXs|iconTag|iconXl/.test(expr) || !/icon/.test(expr)) bad.push(`${path.relative(root, f)}: ${expr}`);
      }
    }
    expect(bad).toEqual([]);
  });

  it('фото закладу без фото на мініатюрі 56 — іконка 32', async () => {
    await render(<ThemeProvider><VenuePhoto source={null} size={size.thumb} /></ThemeProvider>);
    expect(screen.getByTestId('icon-storefront', { includeHiddenElements: true })).toHaveStyle({ width: size.iconLg, height: size.iconLg });
  });

  it('фото закладу на мапі: іконка 24, позначка паузи 14', async () => {
    await render(<ThemeProvider><VenuePhoto source={null} size={48} round suspended /></ThemeProvider>);
    expect(screen.getByTestId('icon-storefront', { includeHiddenElements: true })).toHaveStyle({ width: size.icon, height: size.icon });
    expect(screen.getByTestId('icon-pause_circle', { includeHiddenElements: true })).toHaveStyle({ width: size.iconChip, height: size.iconChip });
  });

  it('галочка в рядку вибору — 14', async () => {
    const view = await render(<ThemeProvider><SelectRow title="Круасан" selected onPress={jest.fn()} /></ThemeProvider>);
    expect(view.getByTestId('icon-check', { includeHiddenElements: true })).toHaveStyle({ width: size.iconChip, height: size.iconChip });
  });
});
