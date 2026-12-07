import { parseArgs } from 'node:util';
import { createApiKey, listApiKeys, revokeApiKey } from './api-key-setup';
import { createCliPool, runCli } from './cli-support';

const USAGE = `Ключі доступу B2C-модуля (заголовок X-API-Key).

  npm run apikey:create -- --name b2c-module   створити ключ (значення показується один раз)
  npm run apikey:list                          перелік ключів (без значень)
  npm run apikey:revoke -- --id <uuid>         відкликати ключ (діє з наступного запиту)

Одночасно діють не більше двох ключів: новий створюють до відкликання старого.`;

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { name: { type: 'string' }, id: { type: 'string' }, help: { type: 'boolean' } },
  });
  const command = positionals[0];
  const ready =
    (command === 'create' && values.name !== undefined) ||
    (command === 'revoke' && values.id !== undefined) ||
    command === 'list';
  if (values.help || !ready) {
    process.stdout.write(`${USAGE}\n`);
    if (!values.help) process.exitCode = 1;
    return;
  }

  const pool = createCliPool();
  try {
    if (command === 'create') {
      const created = await createApiKey(pool, values.name ?? '');
      process.stdout.write(
        `Готово. Ключ ${created.id}:\n\n${created.key}\n\n` +
          'Збережіть його зараз і передайте B2C-модулю захищеним каналом: у базі лишається лише його відбиток.\n',
      );
    } else if (command === 'revoke') {
      await revokeApiKey(pool, values.id ?? '');
      process.stdout.write('Ключ відкликано.\n');
    } else {
      for (const key of await listApiKeys(pool)) {
        const state = key.revokedAt === null ? 'діє' : `відкликано ${key.revokedAt.toISOString()}`;
        process.stdout.write(`${key.id}  ${key.name}  створено ${key.createdAt.toISOString()}  ${state}\n`);
      }
    }
  } finally {
    await pool.end();
  }
}

runCli(main);
