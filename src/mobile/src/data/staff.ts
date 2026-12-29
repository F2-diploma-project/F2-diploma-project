/** Персонал закладу — `/v1/venue/staff` (`docs/api/openapi.yaml`, схеми `Staff`, `CreateCashierRequest`, `DisplayName`). */
import { getRandomBytes } from 'expo-crypto';
import type { StaffRole } from './auth';

export interface Staff {
  id: string;
  login: string;
  display_name: string;
  role: StaffRole;
  is_active: boolean;
  created_at: string;
}

export interface CreateCashierRequest {
  display_name: string;
  login: string;
  password: string;
}

/** `PATCH /v1/venue/staff/{staffId}`: хоч одне поле. */
export type StaffPatch = { is_active?: boolean; display_name?: string };

export type StaffErrorCode = 'LOGIN_TAKEN' | 'VALIDATION' | 'NOT_FOUND' | 'FORBIDDEN' | 'NETWORK';

/** Текст для 403: повтор не допоможе, потрібен інший обліковий запис. */
export const FORBIDDEN_TEXT = 'Немає доступу до цієї дії. Увійдіть під іншим обліковим записом.';

export class StaffError extends Error {
  constructor(public readonly code: StaffErrorCode) {
    super(code);
  }
}

export interface StaffService {
  list(filter?: { is_active?: boolean }): Promise<Staff[]>;
  create(input: CreateCashierRequest): Promise<Staff>;
  update(staffId: string, patch: StaffPatch): Promise<Staff>;
  anonymize(staffId: string): Promise<void>;
}

/** Межі з API. */
export const DISPLAY_NAME_MAX = 100;
export const LOGIN_MIN = 3;
export const LOGIN_MAX = 100;
export const LOGIN_PATTERN = /^[A-Za-z0-9._-]+$/;
export const PASSWORD_MIN = 12;
export const PASSWORD_MAX = 128;

/** 31 знак без схожих на око (i, l, o, 0, 1): пароль легко продиктувати й переписати. */
const PASSWORD_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';

/**
 * Тимчасовий пароль касира (П24): 4 групи по 4 знаки через дефіс, 19 символів ≥ PASSWORD_MIN.
 * Криптографічно стійкі випадкові байти (`expo-crypto`); байти ≥ 248 відкидаємо, щоб усі знаки були рівноймовірні.
 */
export function generatePassword(): string {
  const limit = Math.floor(256 / PASSWORD_ALPHABET.length) * PASSWORD_ALPHABET.length;
  const chars: string[] = [];
  while (chars.length < 16) {
    for (const byte of getRandomBytes(32)) {
      if (byte < limit && chars.length < 16) chars.push(PASSWORD_ALPHABET[byte % PASSWORD_ALPHABET.length] ?? '');
    }
  }
  return [0, 4, 8, 12].map((i) => chars.slice(i, i + 4).join('')).join('-');
}

/** Імʼя після знеособлення — як у бекенді (`ANONYMIZED_DISPLAY_NAME`); логін стає `anonymized-…`. */
export const ANONYMIZED_NAME = 'Знеособлений працівник';
export const ANONYMIZED_LOGIN_PREFIX = 'anonymized-';

/** У схемі `Staff` немає `anonymized_at`, тому знеособленого впізнаємо за службовим логіном. */
export const isAnonymized = (s: Pick<Staff, 'login'>) => s.login.startsWith(ANONYMIZED_LOGIN_PREFIX);

export type CashierErrors = Record<keyof CreateCashierRequest, string | null>;

/** Перевірка форми «Новий касир» за правилами `CreateCashierRequest`. */
export function validateCashier(f: CreateCashierRequest): CashierErrors {
  const name = f.display_name.trim();
  const login = f.login.trim();
  return {
    display_name: !name ? "Вкажіть імʼя" : name.length > DISPLAY_NAME_MAX ? `Не довше ${DISPLAY_NAME_MAX} символів` : null,
    login: !login
      ? 'Вкажіть логін'
      : !LOGIN_PATTERN.test(login)
        ? 'Лише латинські літери, цифри, крапка, дефіс або підкреслення'
        : login.length < LOGIN_MIN
          ? `Щонайменше ${LOGIN_MIN} символи`
          : login.length > LOGIN_MAX
            ? `Не довше ${LOGIN_MAX} символів`
            : null,
    password: f.password.length < PASSWORD_MIN
      ? `Щонайменше ${PASSWORD_MIN} символів · зараз ${f.password.length}`
      : f.password.length > PASSWORD_MAX
        ? `Не довше ${PASSWORD_MAX} символів`
        : null,
  };
}
