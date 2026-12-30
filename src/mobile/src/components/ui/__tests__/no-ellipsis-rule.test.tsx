import fs from 'fs';
import path from 'path';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { ThemeProvider } from '../../../theme';
import { SalesChart } from '../../../features/analytics/SalesChart';
import { AppButton } from '../AppButton';
import { ButtonRow } from '../ButtonRow';
import { MenuOption } from '../MenuOption';
import { TextField } from '../TextField';
import type { TrendPoint } from '../../../data/analytics';

jest.mock('react-native/Libraries/Utilities/useColorScheme', () => ({ __esModule: true, default: () => 'light' }));
let mockFontScale = 1;
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({
  __esModule: true,
  default: () => ({ width: 375, height: 812, scale: 2, fontScale: mockFontScale }),
}));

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
      const src = fs.readFileSync(f, 'utf8');
      src.split('\n').forEach((line, i) => {
        if (/\b(numberOfLines|ellipsizeMode|adjustsFontSizeToFit)\b/.test(line)) bad.push(`${rel}:${i + 1}`);
      });
    }
    expect(bad).toEqual([]);
  });

  // Бібліотека (React Native Paper) сама ставить numberOfLines={1} у Button, Menu.Item, SegmentedButtons,
  // List.Item, Chip, Card.Title, Appbar.Content, Snackbar; пошук по нашому коду цього не бачить (аудит 2026-12-30).
  it('у коді немає бібліотечних компонентів, що обрізають текст (крім службової сторінки «Тема»)', () => {
    const root = path.resolve(__dirname, '../../..');
    const allowed = new Set([path.join('components', 'ThemeShowcase.tsx')]);
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) { if (e.name !== '__tests__') walk(p); } else if (/\.(tsx?|jsx?)$/.test(p)) files.push(p);
      }
    };
    walk(root);
    const truncating = /<(Button|Menu\.Item|SegmentedButtons|List\.Item|Chip|Card\.Title|Appbar\.Content|Snackbar)\b/;
    const bad: string[] = [];
    for (const f of files) {
      const rel = path.relative(root, f);
      if (allowed.has(rel)) continue;
      const src = fs.readFileSync(f, 'utf8');
      if (!/from 'react-native-paper'/.test(src)) continue;
      src.split('\n').forEach((line, i) => {
        if (truncating.test(line)) bad.push(`${rel}:${i + 1}`);
      });
    }
    expect(bad).toEqual([]);
  });

  /** Усі елементи дерева, яким хтось (ми чи бібліотека) поставив numberOfLines або ellipsizeMode. */
  interface TreeNode { type: unknown; props: Record<string, unknown>; children: (TreeNode | string)[] }
  const truncated = (root: unknown): string[] => {
    const found: string[] = [];
    const visit = (node: TreeNode | string) => {
      if (typeof node === 'string') return;
      if (node.props.numberOfLines !== undefined || node.props.ellipsizeMode !== undefined) found.push(String(node.props.testID ?? node.type));
      node.children.forEach(visit);
    };
    visit(root as TreeNode);
    return found;
  };

  it('кнопки, ряд кнопок і пункт меню не обрізають підпис ніде в дереві (і в бібліотеці теж)', async () => {
    const { container } = await render(
      <ThemeProvider>
        <ButtonRow>
          <AppButton variant="outlined" icon="add" label="Зберегти чернетку й повернутися" onPress={() => {}} />
          <AppButton label="Опублікувати всі лоти" loading onPress={() => {}} />
        </ButtonRow>
        <AppButton variant="tonal" label="Спробувати ще раз" onPress={() => {}} />
        <AppButton variant="text" label="Це не те" disabled onPress={() => {}} />
        <MenuOption title="Тернопіль (Київ, Україна) · дуже довга назва" onPress={() => {}} trailing={null} />
      </ThemeProvider>,
    );
    expect(truncated(container)).toEqual([]);
  });

  it('поле з довгим підписом: підпис над полем, без обрізання ніде в дереві', async () => {
    const { container } = await render(<ThemeProvider><TextField label="Собівартість однієї порції, ₴" value="" onChangeText={() => {}} /></ThemeProvider>);
    // Без цього рішення сама бібліотека обрізала б підпис — перевірка справді його бачить.
    expect(truncated(container).length).toBeGreaterThan(0);
    await act(async () => {
      fireEvent(screen.getByTestId('text-field-label-measure', { includeHiddenElements: true }), 'textLayout', { nativeEvent: { lines: [{}, {}] } });
    });
    expect(truncated(container)).toEqual([]);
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
