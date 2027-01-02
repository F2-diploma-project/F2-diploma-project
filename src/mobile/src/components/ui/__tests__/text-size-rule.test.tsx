import fs from 'fs';
import path from 'path';

/**
 * Розмір дрібного тексту (рішення Марії, 2027-01-02): усе, що людина має прочитати, щоб діяти, — 14 (body/medium).
 * 12 (body/small) — лише для необовʼязкового: підписи осей графіка, версія застосунку, «У команді з…»,
 * стара закреслена ціна.
 */
const root = path.resolve(__dirname, '../../..');

function sources(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) return e.name === '__tests__' || full.endsWith(path.join('app', 'dev')) ? [] : sources(full);
    return e.name.endsWith('.tsx') ? [full] : [];
  });
}

/** Дозволені місця для 12: закреслена стара ціна, версія, «У команді з…». Осі графіка — label/small. */
const allowed = [/styles\.strike|s\.oldPrice/, /Версія \{VERSION\}/, /У команді з/];

describe('правило 14 / 12', () => {
  const lines = sources(root).flatMap((file) =>
    fs
      .readFileSync(file, 'utf8')
      .split('\n')
      .map((line, i) => ({ where: `${path.relative(root, file)}:${String(i + 1)}`, line }))
      .filter(({ line }) => line.includes('type.bodySmall')),
  );

  it('body/small (12) стоїть лише на необовʼязковому тексті', () => {
    const wrong = lines.filter(({ line }) => !allowed.some((re) => re.test(line))).map(({ where }) => where);
    expect(wrong).toEqual([]);
  });

  it('дозволені 12 справді є (правило не порожнє)', () => {
    expect(lines.length).toBeGreaterThan(0);
  });
});
