import { INestApplicationContext } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { POS_CLOCK } from '../../src/pos/pos.tokens';
import { RAW_VISION_PORT } from '../../src/recognition-worker/budgeted-vision';
import { RECOGNITION_WORKER_OPTIONS, type RecognitionWorkerOptions } from '../../src/recognition-worker/retry.policy';
import type { VisionPort } from '../../src/recognition-worker/vision/vision.port';
import { WorkerModule } from '../../src/worker.module';

export interface TestWorker {
  context: INestApplicationContext;
  close: () => Promise<void>;
}

/**
 * Starts the recognition Worker (the same module as `dist/worker.js`) inside the test process,
 * with the raw Vision adapter replaced by the given stand-in (the daily budget wrapper stays in place). Never talks to a real Vision service.
 * `extra.posClock` fixes the clock of the POS stock import.
 */
export async function createTestWorker(
  vision: VisionPort,
  options?: RecognitionWorkerOptions,
  extra?: { posClock?: () => Date },
): Promise<TestWorker> {
  let builder = Test.createTestingModule({ imports: [WorkerModule] }).overrideProvider(RAW_VISION_PORT).useValue(vision);
  if (options) builder = builder.overrideProvider(RECOGNITION_WORKER_OPTIONS).useValue(options);
  if (extra?.posClock) builder = builder.overrideProvider(POS_CLOCK).useValue(extra.posClock);
  const moduleRef = await builder.compile();
  moduleRef.useLogger(false);
  await moduleRef.init();
  return { context: moduleRef, close: () => moduleRef.close() };
}
