import { Pool } from 'pg';
import { LOGIN_MAX, LOGIN_MIN, LOGIN_PATTERN, PASSWORD_MAX, PASSWORD_MIN } from '../auth/auth.dto';
import { PasswordHasher } from '../auth/password-hasher';
import { isUniqueViolation } from '../database/transaction';
import { DISPLAY_NAME_MAX, DISPLAY_NAME_MIN } from '../staff/staff.dto';
import { usersRepository } from '../users/users.repository';

/** A setup problem explained to the person running the command (in Ukrainian). */
export class SetupError extends Error {}

export function check(condition: boolean, message: string): asserts condition {
  if (!condition) throw new SetupError(message);
}

/** The same limits as the API (auth.dto.ts, staff.dto.ts). */
export function validateAccount(login: string, displayName: string, password: string): void {
  check(
    login.length >= LOGIN_MIN && login.length <= LOGIN_MAX && LOGIN_PATTERN.test(login),
    `Логін: ${String(LOGIN_MIN)}–${String(LOGIN_MAX)} символів, лише латинські літери, цифри, «.», «_», «-».`,
  );
  check(
    displayName.trim().length >= DISPLAY_NAME_MIN && displayName.length <= DISPLAY_NAME_MAX,
    `Ім'я для показу: від ${String(DISPLAY_NAME_MIN)} до ${String(DISPLAY_NAME_MAX)} символів.`,
  );
  check(
    password.length >= PASSWORD_MIN && password.length <= PASSWORD_MAX,
    `Пароль: від ${String(PASSWORD_MIN)} до ${String(PASSWORD_MAX)} символів.`,
  );
}

export interface OperatorInput {
  login: string;
  displayName: string;
  password: string;
}

/**
 * Creates a platform operator: an account of no venue that connects venues to the platform.
 * Only this command creates operators; there is no sign-up and no API for it.
 */
export async function createOperator(
  pool: Pool,
  hasher: PasswordHasher,
  input: OperatorInput,
): Promise<{ operatorId: string }> {
  validateAccount(input.login, input.displayName, input.password);
  const passwordHash = await hasher.hash(input.password);
  try {
    const operatorId = await usersRepository.insertOperator(pool, {
      login: input.login,
      displayName: input.displayName,
      passwordHash,
    });
    return { operatorId };
  } catch (error) {
    if (isUniqueViolation(error)) throw new SetupError(`Логін «${input.login}» уже зайнятий.`);
    throw error;
  }
}
