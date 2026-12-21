import { Pool } from 'pg';
import { LOGIN_MAX, LOGIN_MIN, LOGIN_PATTERN, PASSWORD_MAX, PASSWORD_MIN } from '../auth/auth.dto';
import { PasswordHasher } from '../auth/password-hasher';
import { isUniqueViolation, withTransaction } from '../database/transaction';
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

export interface NewVenue {
  name: string;
  address: string;
  latitude: number;
  longitude: number;
  timezone?: string;
}

export const DEFAULT_TIMEZONE = 'Europe/Kyiv';

export function isKnownTimeZone(timezone: string): boolean {
  try {
    new Intl.DateTimeFormat('en', { timeZone: timezone });
    return true;
  } catch {
    return false;
  }
}

export function validateVenue(venue: NewVenue): void {
  check(venue.name.trim().length > 0 && venue.name.length <= 200, 'Назва закладу: від 1 до 200 символів.');
  check(venue.address.trim().length > 0 && venue.address.length <= 300, 'Адреса закладу: від 1 до 300 символів.');
  check(Number.isFinite(venue.latitude) && Math.abs(venue.latitude) <= 90, 'Широта: число від -90 до 90.');
  check(Number.isFinite(venue.longitude) && Math.abs(venue.longitude) <= 180, 'Довгота: число від -180 до 180.');
  check(
    venue.timezone === undefined || isKnownTimeZone(venue.timezone),
    'Часовий пояс: назва IANA, напр. Europe/Kyiv.',
  );
}

/** The given venue id does not exist. */
export class VenueNotFoundError extends Error {}

export interface NewAdminAccount {
  login: string;
  displayName: string;
  passwordHash: string;
}

/**
 * Inserts an admin, together with a new venue unless an existing venue id is given, in one transaction.
 * Input must already be validated. A taken login surfaces as the PostgreSQL unique violation, so the CLI
 * and the API each word it their own way.
 */
export async function insertVenueAdmin(
  pool: Pool,
  venue: NewVenue | { id: string },
  account: NewAdminAccount,
): Promise<{ venueId: string; adminId: string }> {
  return withTransaction(pool, async (client) => {
    let venueId: string;
    if ('id' in venue) {
      const found = await client.query('SELECT 1 FROM venues WHERE id = $1', [venue.id]);
      if (found.rowCount !== 1) throw new VenueNotFoundError(venue.id);
      venueId = venue.id;
    } else {
      const created = await client.query<{ id: string }>(
        `INSERT INTO venues (name, address, latitude, longitude, timezone)
         VALUES ($1, $2, $3, $4, $5) RETURNING id`,
        [venue.name.trim(), venue.address.trim(), venue.latitude, venue.longitude, venue.timezone ?? DEFAULT_TIMEZONE],
      );
      const row = created.rows[0];
      if (!row) throw new Error('INSERT INTO venues returned no row');
      venueId = row.id;
    }
    const admin = await usersRepository.insert(client, {
      venueId,
      login: account.login,
      displayName: account.displayName,
      passwordHash: account.passwordHash,
      role: 'admin',
    });
    return { venueId, adminId: admin.id };
  });
}
