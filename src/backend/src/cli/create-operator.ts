import { parseArgs } from 'node:util';
import { PasswordHasher } from '../auth/password-hasher';
import { createOperator, SetupError } from '../platform/platform-setup';
import { createCliPool, readHidden, runCli } from './cli-support';

const USAGE = `Створення оператора платформи (підключає заклади, видає ключі API).

  npm run operator:create -- --login operator.ira --name "Ірина Мельник"

Пароль вводиться в терміналі (не показується) або береться зі змінної OPERATOR_PASSWORD.
Оператор не належить жодному закладу. Самореєстрації немає: операторів створює лише ця команда.`;

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      login: { type: 'string' },
      name: { type: 'string' },
      help: { type: 'boolean' },
    },
  });
  if (values.help || values.login === undefined || values.name === undefined) {
    process.stdout.write(`${USAGE}\n`);
    if (!values.help) process.exitCode = 1;
    return;
  }

  let password = process.env.OPERATOR_PASSWORD;
  if (password === undefined || password === '') {
    password = await readHidden('Пароль оператора: ');
    const repeated = await readHidden('Повторіть пароль: ');
    if (password !== repeated) throw new SetupError('Паролі не збігаються.');
  }

  const pool = createCliPool();
  try {
    const result = await createOperator(pool, new PasswordHasher(), {
      login: values.login,
      displayName: values.name,
      password,
    });
    process.stdout.write(`Готово. Оператор «${values.login}»: ${result.operatorId}.\n`);
  } finally {
    await pool.end();
  }
}

runCli(main);
