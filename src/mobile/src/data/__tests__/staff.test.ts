import { createMockBackend } from '../mockStore';
import { ANONYMIZED_NAME, isAnonymized, StaffError, validateCashier } from '../staff';

const make = (staff?: 'ok' | 'none') => createMockBackend({ delayMs: 0, staff });

describe('персонал (заглушка /v1/venue/staff)', () => {
  it('список: касири й адміністратор у форматі Staff', async () => {
    const list = await make().staff.list();
    expect(list.map((s) => s.display_name)).toEqual(expect.arrayContaining(['Олена Коваль', 'Анна Мельник', 'Ігор Савчук', 'Марія Гнатюк']));
    for (const s of list) {
      expect(s).toEqual(expect.objectContaining({ id: expect.any(String), login: expect.any(String), role: expect.stringMatching(/^(admin|cashier)$/), is_active: expect.any(Boolean), created_at: expect.any(String) }));
    }
    expect(list.find((s) => s.login === 'cashier.ihor')?.is_active).toBe(false);
  });

  it('фільтр is_active', async () => {
    const off = await make().staff.list({ is_active: false });
    expect(off.map((s) => s.login)).toEqual(['cashier.ihor']);
  });

  it('без касирів — лише адміністратор', async () => {
    const list = await make('none').staff.list();
    expect(list.every((s) => s.role === 'admin')).toBe(true);
  });

  it('створення касира: роль cashier, активний; зайнятий логін — LOGIN_TAKEN', async () => {
    const backend = make();
    const created = await backend.staff.create({ display_name: ' Тарас Бондар ', login: 'cashier.taras', password: 'Hlib-Zhyto-2026' });
    expect(created).toEqual(expect.objectContaining({ display_name: 'Тарас Бондар', login: 'cashier.taras', role: 'cashier', is_active: true }));
    expect((await backend.staff.list()).some((s) => s.id === created.id)).toBe(true);
    await expect(backend.staff.create({ display_name: 'Ще одна', login: 'Cashier.Olena', password: 'Hlib-Zhyto-2026' })).rejects.toEqual(new StaffError('LOGIN_TAKEN'));
    await expect(backend.staff.create({ display_name: 'Х', login: 'x.y', password: 'short' })).rejects.toEqual(new StaffError('VALIDATION'));
  });

  it('вимкнення й увімкнення', async () => {
    const backend = make();
    const [olena] = (await backend.staff.list()).filter((s) => s.login === 'cashier.olena');
    expect((await backend.staff.update(olena.id, { is_active: false })).is_active).toBe(false);
    expect((await backend.staff.update(olena.id, { is_active: true })).is_active).toBe(true);
    await expect(backend.staff.update('nope', { is_active: false })).rejects.toEqual(new StaffError('NOT_FOUND'));
  });

  it('адміністратора, зокрема себе, не вимкнути й не знеособити — як на сервері (403); імʼя змінити можна', async () => {
    const backend = make();
    const [admin] = (await backend.staff.list()).filter((s) => s.role === 'admin');
    await expect(backend.staff.update(admin.id, { is_active: false })).rejects.toEqual(new StaffError('FORBIDDEN'));
    await expect(backend.staff.anonymize(admin.id)).rejects.toEqual(new StaffError('FORBIDDEN'));
    expect((await backend.staff.list()).find((s) => s.id === admin.id)?.is_active).toBe(true);
    expect((await backend.staff.update(admin.id, { display_name: 'Марія Гуцуляк' })).display_name).toBe('Марія Гуцуляк');
  });

  it('знеособлення: ім\'я «Знеособлений працівник», службовий логін, вимкнений', async () => {
    const backend = make();
    const [anna] = (await backend.staff.list()).filter((s) => s.login === 'cashier.anna');
    await backend.staff.anonymize(anna.id);
    const after = (await backend.staff.list()).find((s) => s.id === anna.id)!;
    expect(after.display_name).toBe(ANONYMIZED_NAME);
    expect(after.is_active).toBe(false);
    expect(isAnonymized(after)).toBe(true);
    expect(after.login).not.toContain('anna');
  });
});

describe('перевірка форми «Новий касир»', () => {
  const ok = { display_name: 'Тарас Бондар', login: 'cashier.taras', password: 'Hlib-Zhyto-2026' };
  it('правильні дані — без помилок', () => {
    expect(validateCashier(ok)).toEqual({ display_name: null, login: null, password: null });
  });
  it('пароль коротший за 12 — показує, скільки зараз', () => {
    expect(validateCashier({ ...ok, password: 'Hlib-26' }).password).toBe('Щонайменше 12 символів · зараз 7');
  });
  it('логін лише з латиниці, цифр, крапки, дефіса або _', () => {
    expect(validateCashier({ ...ok, login: 'касир' }).login).toBe('Лише латинські літери, цифри, крапка, дефіс або підкреслення');
    expect(validateCashier({ ...ok, login: 'ab' }).login).toBe('Щонайменше 3 символи');
  });
  it("порожнє імʼя", () => {
    expect(validateCashier({ ...ok, display_name: '  ' }).display_name).toBe("Вкажіть імʼя");
  });
});
