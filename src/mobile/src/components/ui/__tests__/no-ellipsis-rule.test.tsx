import fs from 'fs';
import path from 'path';
import { render, screen } from '@testing-library/react-native';
import { ThemeProvider } from '../../../theme';
import { SalesChart } from '../../../features/analytics/SalesChart';
import type { TrendPoint } from '../../../data/analytics';

jest.mock('react-native/Libraries/Utilities/useColorScheme', () => ({ __esModule: true, default: () => 'light' }));
let mockFontScale = 1;
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({
  __esModule: true,
  default: () => ({ width: 375, height: 812, scale: 2, fontScale: mockFontScale }),
}));

/** Файли, які ще чекають на виправлення в іншій гілці; список має лише скорочуватися. */
const PENDING: string[] = ['components/ui/BottomNav.tsx'];

const month: TrendPoint[] = Array.from({ length: 30 }, (_, i) => ({
  date: `2026-12-${String(i + 1).padStart(2, '0')}`,
  revenue_minor: 1000 * (i + 1),
})) as TrendPoint[];

/** Правило тексту (рішення Марії 2026-12-29): текст переноситься, а не обрізається трьома крапками. */
describe('Правило тексту: без обрізання трьома крапками', () => {
  it('у коді немає numberOfLines, ellipsizeMode чи adjustsFontSizeToFit', () => {
    const root = path.resolve(__dirname, '../../..');
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) { if (e.name !== '__tests__') walk(p); } else if (/\.(tsx?|jsx?)$/.test(p)) files.push(p);
      }
    };
    walk(root);
    const bad: string[] = [];
    for (const f of files) {
      const rel = path.relative(root, f);
      if (PENDING.includes(rel)) continue;
      const src = fs.readFileSync(f, 'utf8');
      src.split('\n').forEach((line, i) => {
        if (/\b(numberOfLines|ellipsizeMode|adjustsFontSizeToFit)\b/.test(line)) bad.push(`${rel}:${i + 1}`);
      });
    }
    expect(bad).toEqual([]);
  });

  it('графік за 30 днів: пʼять дат за звичайного шрифту', async () => {
    mockFontScale = 1;
    await render(<ThemeProvider><SalesChart points={month} period="month" /></ThemeProvider>);
    expect(screen.getAllByTestId('chart-date', { includeHiddenElements: true })).toHaveLength(5);
  });

  it('графік за 30 днів із великим системним шрифтом: менше дат, ширші підписи', async () => {
    mockFontScale = 2;
    await render(<ThemeProvider><SalesChart points={month} period="month" /></ThemeProvider>);
    const dates = screen.getAllByTestId('chart-date', { includeHiddenElements: true });
    expect(dates).toHaveLength(3);
    expect(dates[0]).toHaveStyle({ width: 104 });
  });
});
