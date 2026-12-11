import { PasswordHasher } from '../auth/password-hasher';
import { createCliPool, runCli } from './cli-support';
import { DEV_SEED, seedDev, SetupError } from './staff-setup';

/** Demo accounts and menu for local development only; the password comes from SEED_PASSWORD in .env. */
async function main(): Promise<void> {
  if (process.env.NODE_ENV === 'production') {
    throw new SetupError('Тестові дані не можна створювати в робочому середовищі (NODE_ENV=production).');
  }
  const password = process.env.SEED_PASSWORD;
  if (password === undefined || password === '') {
    throw new SetupError('Задайте SEED_PASSWORD у src/backend/.env.');
  }

  const pool = createCliPool();
  try {
    const outcome = await seedDev(pool, new PasswordHasher(), password);
    const logins = `${DEV_SEED.admin.login}, ${DEV_SEED.cashier.login}`;
    process.stdout.write(
      outcome === 'created'
        ? `Створено заклад «${DEV_SEED.venue.name}», облікові записи (${logins}) і демо-меню.\n`
        : `Тестові облікові записи вже є (${logins}); демо-меню додано, якщо його ще не було.\n`,
    );
  } finally {
    await pool.end();
  }
}

runCli(main);
