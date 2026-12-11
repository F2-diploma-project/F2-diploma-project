import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { WorkerEnv } from '../config/env';
import { DatabaseModule } from '../database/database.module';
import { LotsModule } from '../lots/lots.module';
import { LotsService } from '../lots/lots.service';
import { ImageStoragePort } from '../recognition/image-storage.port';
import { DRAFT_LOT_WRITER, IMAGE_STORAGE } from '../recognition/recognition.tokens';
import { S3ImageStorage } from '../recognition/s3-image-storage';
import { ProcessRecognitionUseCase } from './process-recognition.use-case';
import { RecognitionConsumer } from './recognition.consumer';
import { FakeVisionAdapter } from './vision/fake-vision.adapter';
import { VISION_PORT, VisionPort } from './vision/vision.port';

@Module({
  imports: [DatabaseModule, LotsModule],
  providers: [
    ProcessRecognitionUseCase,
    RecognitionConsumer,
    { provide: DRAFT_LOT_WRITER, useExisting: LotsService },
    {
      provide: IMAGE_STORAGE,
      inject: [ConfigService],
      useFactory: (config: ConfigService<WorkerEnv, true>): ImageStoragePort =>
        new S3ImageStorage({
          S3_ENDPOINT: config.get('S3_ENDPOINT', { infer: true }),
          S3_REGION: config.get('S3_REGION', { infer: true }),
          S3_BUCKET: config.get('S3_BUCKET', { infer: true }),
          S3_ACCESS_KEY_ID: config.get('S3_ACCESS_KEY_ID', { infer: true }),
          S3_SECRET_ACCESS_KEY: config.get('S3_SECRET_ACCESS_KEY', { infer: true }),
        }),
    },
    {
      provide: VISION_PORT,
      inject: [ConfigService],
      useFactory: (config: ConfigService<WorkerEnv, true>): VisionPort => {
        // The Gemini adapter arrives in a later slice; until then only the fake provider exists.
        if (config.get('VISION_PROVIDER', { infer: true }) !== 'fake') {
          throw new Error('VISION_PROVIDER=gemini is not implemented yet');
        }
        return new FakeVisionAdapter([]);
      },
    },
  ],
})
export class RecognitionWorkerModule {}
