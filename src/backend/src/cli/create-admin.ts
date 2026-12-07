import { parseArgs } from 'node:util';
import { PasswordHasher } from '../auth/password-hasher';
import { createCliPool, readHidden, runCli } from './cli-support';
import { createAdmin, NewVenue, SetupError } from './staff-setup';

const USAGE = `Створення адміністратора закладу.

Новий заклад:
  npm run admin:create -- --login admin.taras --name "Тарас Бойко" \\
    --venue-name "Кав'ярня «Зерно»" --venue-address "вул. Січових Стрільців, 5, Львів" \\
    --lat 49.84 --lng 24.03 [--timezone Europe/Kyiv]

Ще один адміністратор наявного закладу:
  npm run admin:create -- --login admin.second --name "Ім'я" --venue-id <uuid>

Пароль вводиться в терміналі (не показується) або береться зі змінної ADMIN_PASSWORD.`;

function parseNumber(value: string | undefined, label: string): number {
  const parsed = Number(value);
  if (value === undefined || value.trim() === '' || !Number.isFinite(parsed)) {
    throw new SetupError(`${label}: потрібне число.`);
  }
  return parsed;
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      login: { type: 'string' },
      name: { type: 'string' },
      'venue-id': { type: 'string' },
      'venue-name': { type: 'string' },
      'venue-address': { type: 'string' },
      lat: { type: 'string' },
      lng: { type: 'string' },
      timezone: { type: 'string' },
      help: { type: 'boolean' },
    },
  });
  if (values.help || values.login === undefined || values.name === undefined) {
    process.stdout.write(`${USAGE}\n`);
    if (!values.help) process.exitCode = 1;
    return;
  }

  const venue: NewVenue | { id: string } =
    values['venue-id'] !== undefined
      ? { id: values['venue-id'] }
      : {
          name: values['venue-name'] ?? '',
          address: values['venue-address'] ?? '',
          latitude: parseNumber(values.lat, 'Широта (--lat)'),
          longitude: parseNumber(values.lng, 'Довгота (--lng)'),
          timezone: values.timezone,
        };

  let password = process.env.ADMIN_PASSWORD;
  if (password === undefined || password === '') {
    password = await readHidden('Пароль адміністратора: ');
    const repeated = await readHidden('Повторіть пароль: ');
    if (password !== repeated) throw new SetupError('Паролі не збігаються.');
  }

  const pool = createCliPool();
  try {
    const result = await createAdmin(pool, new PasswordHasher(), {
      venue,
      login: values.login,
      displayName: values.name,
      password,
    });
    process.stdout.write(`Готово. Заклад: ${result.venueId}. Адміністратор «${values.login}»: ${result.adminId}.\n`);
  } finally {
    await pool.end();
  }
}

runCli(main);
