import { validateWorkerEnv } from '../config/env';
import { S3ImageStorage } from '../recognition/s3-image-storage';
import { runCli } from './cli-support';

/** Creates the photo bucket and its one-day expiry rule; safe to run again. */
async function main(): Promise<void> {
  const env = validateWorkerEnv(process.env);
  const storage = new S3ImageStorage(env);
  try {
    await storage.ensureBucket();
    process.stdout.write(`Сховище готове: бакет ${env.S3_BUCKET}, фото видаляються через 1 добу.\n`);
  } finally {
    storage.destroy();
  }
}

runCli(main);
