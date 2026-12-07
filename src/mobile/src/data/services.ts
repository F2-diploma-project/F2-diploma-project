/**
 * Звідки беруться вхід і профіль: тестові дані (за замовчуванням) чи справжній бекенд.
 * Перемикач — `EXPO_PUBLIC_DATA_SOURCE=api` і `EXPO_PUBLIC_API_URL` у `src/mobile/.env` (див. `.env.example`).
 * Лоти, видача, меню й аналітика поки лише на заглушці (`mockStore.ts`).
 */
import type { AuthService } from './auth';
import { createApiClient } from './api/client';
import { createApiAuthService, createApiProfileService } from './api/services';
import { secureStorage } from './api/storage';
import { authService as mockAuthService } from './mockAuth';
import { backend } from './mockStore';
import type { ProfileService } from './profile';

export type DataSource = { kind: 'mock' } | { kind: 'api'; baseUrl: string };

export function resolveDataSource(source: string | undefined, apiUrl: string | undefined): DataSource {
  if (source !== 'api') return { kind: 'mock' };
  const baseUrl = (apiUrl ?? '').trim().replace(/\/+$/, '');
  if (!baseUrl) throw new Error('EXPO_PUBLIC_DATA_SOURCE=api, але не задано EXPO_PUBLIC_API_URL (див. src/mobile/.env.example)');
  return { kind: 'api', baseUrl };
}

// Expo підставляє EXPO_PUBLIC_* під час збирання — звертатися лише так, повним іменем.
export const dataSource = resolveDataSource(process.env.EXPO_PUBLIC_DATA_SOURCE, process.env.EXPO_PUBLIC_API_URL);

function build(): { auth: AuthService; profile: ProfileService } {
  if (dataSource.kind === 'mock') return { auth: mockAuthService, profile: backend.profile };
  const client = createApiClient({ baseUrl: dataSource.baseUrl, storage: secureStorage });
  return { auth: createApiAuthService(client, secureStorage), profile: createApiProfileService(client) };
}

const services = build();
export const authService = services.auth;
export const profileService = services.profile;
