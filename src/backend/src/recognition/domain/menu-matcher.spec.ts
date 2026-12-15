import { matchMenuItem, normalizeName } from './menu-matcher';

const menu = [
  { id: 'm1', name: 'Борщ' },
  { id: 'm2', name: 'Salad Caesar' },
];

describe('menu matcher', () => {
  it('normalizes: trim, lowercase, collapse spaces', () => {
    expect(normalizeName('  БОРЩ ')).toBe('борщ');
    expect(normalizeName('Salad    Caesar')).toBe('salad caesar');
    expect(normalizeName('Salad \t Caesar')).toBe('salad caesar');
  });

  it.each(['Борщ', 'борщ ', 'БОРЩ', ' борщ'])('"%s" matches the same menu item', (name) => {
    expect(matchMenuItem(name, menu)).toEqual(menu[0]);
  });

  it('does not remove inner spaces', () => {
    expect(matchMenuItem('бо рщ', menu)).toBeNull();
    expect(matchMenuItem(' бо рщ', menu)).toBeNull();
  });

  it('collapses repeated spaces on both sides', () => {
    expect(matchMenuItem('salad   caesar', menu)).toEqual(menu[1]);
  });

  it('returns null for an empty menu or unknown name', () => {
    expect(matchMenuItem('Борщ', [])).toBeNull();
    expect(matchMenuItem('Плов', menu)).toBeNull();
  });
});
