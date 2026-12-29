import { generatePassword, PASSWORD_MIN, validateCashier } from '../staff';

describe('generatePassword (П24)', () => {
  it('4 групи по 4 знаки без схожих символів, проходить перевірку форми', () => {
    const p = generatePassword();
    expect(p).toMatch(/^[a-hj-km-np-z2-9]{4}(-[a-hj-km-np-z2-9]{4}){3}$/);
    expect(p.length).toBeGreaterThanOrEqual(PASSWORD_MIN);
    expect(validateCashier({ display_name: 'Тарас Бондар', login: 'cashier.taras', password: p }).password).toBeNull();
  });

  it('щоразу інший', () => {
    expect(new Set(Array.from({ length: 20 }, generatePassword)).size).toBe(20);
  });
});
