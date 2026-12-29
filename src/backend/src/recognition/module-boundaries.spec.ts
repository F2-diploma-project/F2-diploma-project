import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const SRC = join(__dirname, '..');

function sourceFiles(dir: string): string[] {
  if (!existsSync(dir)) return []; // a module not created yet has nothing to import
  return readdirSync(dir).flatMap((entry) => {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return path.endsWith('.ts') && !path.endsWith('.spec.ts') ? [path] : [];
  });
}

function importsOf(file: string): string[] {
  const text = readFileSync(file, 'utf8');
  return [...text.matchAll(/(?:from|import)\s*\(?\s*['"]([^'"]+)['"]/g)].map((m) => m[1] ?? '');
}

function offenders(dirs: string[], forbidden: RegExp): string[] {
  return dirs
    .flatMap((dir) => sourceFiles(join(SRC, dir)))
    .filter((file) => importsOf(file).some((spec) => forbidden.test(spec)))
    .map((file) => relative(SRC, file));
}

describe('module boundaries', () => {
  it('recognition and recognition-worker never import lots.repository', () => {
    expect(offenders(['recognition', 'recognition-worker'], /lots\.repository$/)).toEqual([]);
  });

  it('lots and catalog never import recognition', () => {
    expect(offenders(['lots', 'catalog'], /(^|\/)recognition(-worker)?(\/|$)/)).toEqual([]);
  });

  it('storage is shared infrastructure: it imports no feature module (TC-15.35)', () => {
    expect(offenders(['storage'], /(^|\/)(recognition(-worker)?|lots|platform|catalog|analytics|orders|redemption)(\/|$)/)).toEqual([]);
  });

  it('platform takes photo storage from storage, never from recognition', () => {
    expect(offenders(['platform'], /(^|\/)recognition(-worker)?(\/|$)/)).toEqual([]);
  });

  it('orders, redemption and analytics take only photo addresses from lots, never the surprise internals (R4, TC-15.35)', () => {
    expect(offenders(['orders', 'redemption', 'analytics'], /(^|\/)lots\/surprise(\/|$)/)).toEqual([]);
  });

  it('lots and catalog never import pos or pos-worker (TC-12.10)', () => {
    expect(offenders(['lots', 'catalog'], /(^|\/)pos(-worker)?(\/|$)/)).toEqual([]);
  });

  it('pos and pos-worker never import recognition or lots.repository (TC-12.10)', () => {
    expect(offenders(['pos', 'pos-worker'], /(^|\/)recognition(-worker)?(\/|$)/)).toEqual([]);
    expect(offenders(['pos', 'pos-worker'], /lots\.repository$/)).toEqual([]);
  });

  it('the core modules never import the fiscal module: it can be removed without touching them (FR-FIS-18, D2)', () => {
    expect(
      offenders(['orders', 'redemption', 'analytics', 'lots', 'catalog', 'pos', 'pos-worker', 'recognition', 'recognition-worker'], /(^|\/)fiscal(-worker)?(\/|$)/),
    ).toEqual([]);
  });

  it('fiscal and fiscal-worker reach other modules only through common ports (D2)', () => {
    expect(
      offenders(['fiscal', 'fiscal-worker'], /(^|\/)(pos(-worker)?|recognition(-worker)?|orders|lots|analytics|redemption|catalog)(\/|$)/),
    ).toEqual([]);
    expect(offenders(['fiscal', 'fiscal-worker'], /(?<!fiscal)\.repository$/)).toEqual([]);
  });

  it('the scanner sees the source tree (guards against a vacuous pass)', () => {
    expect(sourceFiles(join(SRC, 'recognition')).length).toBeGreaterThan(5);
    expect(sourceFiles(join(SRC, 'recognition-worker')).length).toBeGreaterThan(3);
    expect(sourceFiles(join(SRC, 'lots')).length).toBeGreaterThan(3);
    expect(sourceFiles(join(SRC, 'catalog')).length).toBeGreaterThan(3);
    expect(sourceFiles(join(SRC, 'storage')).length).toBeGreaterThan(3);
    expect(sourceFiles(join(SRC, 'pos')).length).toBeGreaterThan(0);
    expect(sourceFiles(join(SRC, 'fiscal')).length).toBeGreaterThan(3);
    expect(sourceFiles(join(SRC, 'fiscal-worker')).length).toBeGreaterThan(1);
  });
});
