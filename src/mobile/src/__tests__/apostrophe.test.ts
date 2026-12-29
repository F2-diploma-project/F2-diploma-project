import { readdirSync, readFileSync, statSync } from 'fs';
import { join } from 'path';

// П29 експертної оцінки: в усіх текстах застосунку один апостроф — ʼ (U+02BC), не ' і не ’.
const ROOT = join(__dirname, '..');
const files = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return files(path);
    return /\.(ts|tsx)$/.test(name) ? [path] : [];
  });
const WRONG = /[А-Яа-яІіЇїЄєҐґ]['\u2019][А-Яа-яІіЇїЄєҐґ]/u;

describe('Апостроф в українських словах', () => {
  it('лише ʼ у всіх файлах застосунку', () => {
    const bad = files(ROOT).filter((path) => WRONG.test(readFileSync(path, 'utf8')));
    expect(bad).toEqual([]);
  });
});
