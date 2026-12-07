import { Pool } from 'pg';
import { LOGIN_MAX, LOGIN_MIN, LOGIN_PATTERN, PASSWORD_MAX, PASSWORD_MIN } from '../auth/auth.dto';
import { PasswordHasher } from '../auth/password-hasher';
import { isUniqueViolation, withTransaction } from '../database/transaction';
import { DISPLAY_NAME_MAX, DISPLAY_NAME_MIN } from '../staff/staff.dto';
import { usersRepository } from '../users/users.repository';

/** A setup problem explained to the person running the command (in Ukrainian). */
export class SetupError extends Error {}

export interface NewVenue {
  name: string;
  address: string;
  latitude: number;
  longitude: number;
  timezone?: string;
}

export interface AdminInput {
  venue: NewVenue | { id: string };
  login: string;
  displayName: string;
  password: string;
}

const DEFAULT_TIMEZONE = 'Europe/Kyiv';

function check(condition: boolean, message: string): void {
  if (!condition) throw new SetupError(message);
}

function validateAccount(login: string, displayName: string, password: string): void {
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

function validateVenue(venue: NewVenue): void {
  check(venue.name.trim().length > 0 && venue.name.length <= 200, 'Назва закладу: від 1 до 200 символів.');
  check(venue.address.trim().length > 0 && venue.address.length <= 300, 'Адреса закладу: від 1 до 300 символів.');
  check(Number.isFinite(venue.latitude) && Math.abs(venue.latitude) <= 90, 'Широта: число від -90 до 90.');
  check(Number.isFinite(venue.longitude) && Math.abs(venue.longitude) <= 180, 'Довгота: число від -180 до 180.');
}

/** Creates an admin account, together with a new venue unless an existing venue id is given. All or nothing. */
export async function createAdmin(
  pool: Pool,
  hasher: PasswordHasher,
  input: AdminInput,
): Promise<{ venueId: string; adminId: string }> {
  validateAccount(input.login, input.displayName, input.password);
  if (!('id' in input.venue)) validateVenue(input.venue);
  const passwordHash = await hasher.hash(input.password);

  try {
    return await withTransaction(pool, async (client) => {
      let venueId: string;
      if ('id' in input.venue) {
        const found = await client.query('SELECT 1 FROM venues WHERE id = $1', [input.venue.id]);
        check(found.rowCount === 1, `Заклад з ідентифікатором ${input.venue.id} не знайдено.`);
        venueId = input.venue.id;
      } else {
        const created = await client.query<{ id: string }>(
          `INSERT INTO venues (name, address, latitude, longitude, timezone)
           VALUES ($1, $2, $3, $4, $5) RETURNING id`,
          [
            input.venue.name,
            input.venue.address,
            input.venue.latitude,
            input.venue.longitude,
            input.venue.timezone ?? DEFAULT_TIMEZONE,
          ],
        );
        const row = created.rows[0];
        if (!row) throw new Error('INSERT INTO venues returned no row');
        venueId = row.id;
      }
      const admin = await usersRepository.insert(client, {
        venueId,
        login: input.login,
        displayName: input.displayName,
        passwordHash,
        role: 'admin',
      });
      return { venueId, adminId: admin.id };
    });
  } catch (error) {
    if (isUniqueViolation(error)) throw new SetupError(`Логін «${input.login}» уже зайнятий.`);
    if (error instanceof Error && 'code' in error && error.code === '22P02') {
      throw new SetupError('Ідентифікатор закладу має бути UUID.');
    }
    throw error;
  }
}

/** Demo data for development; logins and names match the mobile app mock data. */
export const DEV_SEED = {
  venue: {
    name: 'Пекарня «Жито»',
    address: 'вул. Хрещатик, 1, Київ',
    latitude: 50.4501,
    longitude: 30.5234,
  },
  admin: { login: 'admin.maria', displayName: 'Марія Гнатюк' },
  cashier: { login: 'cashier.olena', displayName: 'Олена Коваль' },
} as const;

/** Creates the demo venue and accounts once; running it again changes nothing. */
export async function seedDev(pool: Pool, hasher: PasswordHasher, password: string): Promise<'created' | 'exists'> {
  validateAccount(DEV_SEED.admin.login, DEV_SEED.admin.displayName, password);
  const existing = await usersRepository.findForLogin(pool, DEV_SEED.admin.login);
  if (existing) return 'exists';

  const { venueId } = await createAdmin(pool, hasher, {
    venue: DEV_SEED.venue,
    login: DEV_SEED.admin.login,
    displayName: DEV_SEED.admin.displayName,
    password,
  });
  await usersRepository.insert(pool, {
    venueId,
    login: DEV_SEED.cashier.login,
    displayName: DEV_SEED.cashier.displayName,
    passwordHash: await hasher.hash(password),
    role: 'cashier',
  });
  return 'created';
}
