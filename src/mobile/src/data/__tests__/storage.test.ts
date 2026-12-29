/** Сховище входу: на телефоні — захищене сховище, у веб-перегляді — сховище вкладки браузера (expo-secure-store там порожній). */
import { createSessionStorage } from '../api/storage';

describe('сховище входу у веб-перегляді', () => {
  function fakeWebStorage() {
    const items = new Map<string, string>();
    return {
      getItem: (k: string) => items.get(k) ?? null,
      setItem: (k: string, v: string) => void items.set(k, v),
      removeItem: (k: string) => void items.delete(k),
    };
  }

  it('зберігає, читає й стирає ключі', async () => {
    const storage = createSessionStorage(fakeWebStorage());
    expect(await storage.getItem('f2.refresh')).toBeNull();
    await storage.setItem('f2.refresh', 'abc');
    expect(await storage.getItem('f2.refresh')).toBe('abc');
    await storage.deleteItem('f2.refresh');
    expect(await storage.getItem('f2.refresh')).toBeNull();
  });
});
