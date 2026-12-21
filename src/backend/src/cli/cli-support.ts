import { Pool } from 'pg';
import { readDatabaseEnv } from '../config/env';
import { SetupError } from './staff-setup';

/** A pool on the same schema as the API (DATABASE_URL and DB_SCHEMA from .env). */
export function createCliPool(): Pool {
  const env = readDatabaseEnv(process.env);
  return new Pool({ connectionString: env.DATABASE_URL, options: `-c search_path=${env.DB_SCHEMA}` });
}

/** Reads a line from the terminal without echoing it (for passwords). */
export function readHidden(prompt: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const stdin = process.stdin;
    if (!stdin.isTTY) {
      reject(new SetupError('Немає терміналу для введення пароля: задайте змінну ADMIN_PASSWORD або OPERATOR_PASSWORD.'));
      return;
    }
    process.stdout.write(prompt);
    let value = '';
    const cleanup = (): void => {
      stdin.off('data', onData);
      stdin.setRawMode(false);
      stdin.pause();
      process.stdout.write('\n');
    };
    const onData = (chunk: Buffer): void => {
      for (const char of chunk.toString('utf8')) {
        if (char === '\r' || char === '\n') {
          cleanup();
          resolve(value);
          return;
        }
        if (char === '\u0003') {
          cleanup();
          reject(new SetupError('Скасовано.'));
          return;
        }
        if (char === '\u007f' || char === '\b') value = value.slice(0, -1);
        else value += char;
      }
    };
    stdin.setRawMode(true);
    stdin.resume();
    stdin.on('data', onData);
  });
}

/** Runs a command, printing setup problems plainly and anything else as an error. */
export function runCli(main: () => Promise<void>): void {
  main().catch((error: unknown) => {
    if (error instanceof SetupError) {
      process.stderr.write(`Помилка: ${error.message}\n`);
    } else {
      process.stderr.write(`Непередбачена помилка: ${error instanceof Error ? error.message : String(error)}\n`);
    }
    process.exitCode = 1;
  });
}
