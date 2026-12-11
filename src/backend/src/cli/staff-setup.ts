import { Pool, PoolClient } from 'pg';
import { LOGIN_MAX, LOGIN_MIN, LOGIN_PATTERN, PASSWORD_MAX, PASSWORD_MIN } from '../auth/auth.dto';
import { PasswordHasher } from '../auth/password-hasher';
import { catalogRepository } from '../catalog/catalog.repository';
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

/** Demo menu of the venue: the same categories, names and regular prices as the mobile mock data. */
export const DEV_MENU = [
  {
    category: 'Випічка',
    items: [
      { name: 'Круасан з мигдалем', price: 9500, allergens: ['gluten', 'nuts', 'milk'] },
      { name: 'Сирник із родзинками', price: 8000, allergens: ['milk', 'eggs'] },
      { name: 'Кіш зі шпинатом', price: 12000, allergens: ['gluten', 'eggs', 'milk'] },
      { name: 'Багет житній', price: 4800, allergens: ['gluten'] },
    ],
  },
  {
    category: 'Напої',
    items: [
      { name: 'Лимонад домашній', price: 6500, allergens: [] },
      { name: 'Кава фільтр', price: 5500, allergens: [] },
    ],
  },
  {
    category: 'Набори',
    items: [
      { name: 'Сет «Круасан + кава»', price: 14000, allergens: ['gluten', 'milk'] },
      { name: 'Сет «Сирник + чай»', price: 11500, allergens: ['milk', 'eggs'] },
    ],
  },
] as const;

/** Category pairs of the demo venue (bundle suggestions of Snap & Sell): names of the two categories. */
export const DEV_CATEGORY_PAIRS = [['Випічка', 'Напої']] as const;

/** Fills the menu of a venue that has no categories yet (a venue seeded before the menu existed gets it too). */
async function seedDevMenu(pool: Pool, venueId: string): Promise<void> {
  await withTransaction(pool, async (client) => {
    await client.query('SELECT 1 FROM venues WHERE id = $1 FOR UPDATE', [venueId]);
    if ((await catalogRepository.listCategories(client, venueId)).length > 0) {
      await seedDevCategoryPairs(client, venueId);
      return;
    }
    for (const group of DEV_MENU) {
      const category = await catalogRepository.insertCategory(client, venueId, group.category);
      for (const item of group.items) {
        await catalogRepository.insertItem(client, venueId, {
          categoryId: category.id,
          name: item.name,
          basePriceMinor: item.price,
          allergens: [...item.allergens],
        });
      }
    }
    await seedDevCategoryPairs(client, venueId);
  });
}

/** Adds the demo category pairs that are missing; the smaller id is stored first, as the table requires. */
async function seedDevCategoryPairs(client: PoolClient, venueId: string): Promise<void> {
  for (const [first, second] of DEV_CATEGORY_PAIRS) {
    await client.query(
      `INSERT INTO category_pairs (venue_id, category_a_id, category_b_id)
       SELECT $1, least(a.id, b.id), greatest(a.id, b.id)
       FROM categories a, categories b
       WHERE a.venue_id = $1 AND a.name = $2 AND b.venue_id = $1 AND b.name = $3
       ON CONFLICT DO NOTHING`,
      [venueId, first, second],
    );
  }
}

/** Creates the demo venue, accounts and menu once; running it again changes nothing. */
export async function seedDev(pool: Pool, hasher: PasswordHasher, password: string): Promise<'created' | 'exists'> {
  validateAccount(DEV_SEED.admin.login, DEV_SEED.admin.displayName, password);
  const existing = await usersRepository.findForLogin(pool, DEV_SEED.admin.login);
  if (existing) {
    await seedDevMenu(pool, existing.venueId);
    return 'exists';
  }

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
  await seedDevMenu(pool, venueId);
  return 'created';
}
