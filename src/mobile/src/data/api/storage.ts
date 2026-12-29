/**
 * Сховище ключів входу. На телефоні — захищене (Keychain / Keystore), у тестах — у памʼяті.
 * У веб-перегляді (`npx expo start --web`) expo-secure-store порожній, тож там — сховище вкладки браузера
 * (sessionStorage): вхід живе, поки відкрита вкладка, і стирається з її закриттям.
 */
import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';

export interface KeyValueStorage {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  deleteItem(key: string): Promise<void>;
}

/** Захищене сховище телефона: дані доступні лише цьому застосунку й лише після розблокування пристрою. */
const deviceStorage: KeyValueStorage = {
  getItem: (key) => SecureStore.getItemAsync(key),
  setItem: (key, value) => SecureStore.setItemAsync(key, value, { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY }),
  deleteItem: (key) => SecureStore.deleteItemAsync(key),
};

/** Сховище вкладки браузера (Web Storage API). */
export function createSessionStorage(web: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>): KeyValueStorage {
  return {
    getItem: async (key) => web.getItem(key),
    setItem: async (key, value) => web.setItem(key, value),
    deleteItem: async (key) => web.removeItem(key),
  };
}

export const secureStorage: KeyValueStorage = Platform.OS === 'web' ? createSessionStorage(globalThis.sessionStorage) : deviceStorage;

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
