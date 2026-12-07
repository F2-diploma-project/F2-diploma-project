/** Сховище ключів входу. На телефоні — захищене (Keychain / Keystore), у тестах — у пам'яті. */
import * as SecureStore from 'expo-secure-store';

export interface KeyValueStorage {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  deleteItem(key: string): Promise<void>;
}

/** Захищене сховище телефона: дані доступні лише цьому застосунку й лише після розблокування пристрою. */
export const secureStorage: KeyValueStorage = {
  getItem: (key) => SecureStore.getItemAsync(key),
  setItem: (key, value) => SecureStore.setItemAsync(key, value, { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY }),
  deleteItem: (key) => SecureStore.deleteItemAsync(key),
};

export function createMemoryStorage(): KeyValueStorage & { dump(): Record<string, string> } {
  const items = new Map<string, string>();
  return {
    getItem: async (key) => items.get(key) ?? null,
    setItem: async (key, value) => {
      items.set(key, value);
    },
    deleteItem: async (key) => {
      items.delete(key);
    },
    dump: () => Object.fromEntries(items),
  };
}
