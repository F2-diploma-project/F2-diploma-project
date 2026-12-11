import { INestApplicationContext } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { VISION_PORT, VisionPort } from '../../src/recognition-worker/vision/vision.port';
import { WorkerModule } from '../../src/worker.module';

export interface TestWorker {
  context: INestApplicationContext;
  close: () => Promise<void>;
}

/**
 * Starts the recognition Worker (the same module as `dist/worker.js`) inside the test process,
 * with the Vision port replaced by the given stand-in. Never talks to a real Vision service.
 */
export async function createTestWorker(vision: VisionPort): Promise<TestWorker> {
  const moduleRef = await Test.createTestingModule({ imports: [WorkerModule] })
    .overrideProvider(VISION_PORT)
    .useValue(vision)
    .compile();
  moduleRef.useLogger(false);
  await moduleRef.init();
  return { context: moduleRef, close: () => moduleRef.close() };
}
