import { filterByName } from '../search';

const items = [{ name: 'Круасан з мигдалем' }, { name: 'Кіш зі шпинатом' }, { name: 'Кава фільтр' }];

describe('filterByName', () => {
  it('шукає частину назви без урахування регістру', () => {
    expect(filterByName(items, 'КРУАС')).toEqual([items[0]]);
    expect(filterByName(items, 'ка')).toEqual([items[2]]);
  });
  it('обрізає пробіли по краях', () => {
    expect(filterByName(items, '  кіш ')).toEqual([items[1]]);
  });
  it('порожній запит повертає все', () => {
    expect(filterByName(items, '   ')).toHaveLength(3);
  });
  it('нічого не знайдено → порожній масив', () => {
    expect(filterByName(items, 'піца')).toEqual([]);
  });
});
