import { Inject, Module, OnApplicationShutdown } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ThrottlingStorageModule } from '../throttling/throttling-storage.module';
import { Env } from '../config/env';
import { DatabaseModule } from '../database/database.module';
import { LotsModule } from '../lots/lots.module';
import { LotsService } from '../lots/lots.service';
import type { ImageStoragePort } from './image-storage.port';
import { RecognitionQueue } from './recognition.queue';
import { RecognitionService } from './recognition.service';
import { DRAFT_LOT_WRITER, IMAGE_STORAGE, RECOGNITION_QUEUE } from './recognition.tokens';
import { S3ImageStorage } from './s3-image-storage';
import { VenueRecognitionController } from './venue-recognition.controller';

/** The object storage of photos (MinIO locally); exported for the platform module's venue photos. */
export const imageStorageProvider = {
  provide: IMAGE_STORAGE,
  inject: [ConfigService],
  useFactory: (config: ConfigService<Env, true>): ImageStoragePort =>
    new S3ImageStorage({
      S3_ENDPOINT: config.get('S3_ENDPOINT', { infer: true }),
      S3_REGION: config.get('S3_REGION', { infer: true }),
      S3_BUCKET: config.get('S3_BUCKET', { infer: true }),
      S3_ACCESS_KEY_ID: config.get('S3_ACCESS_KEY_ID', { infer: true }),
      S3_SECRET_ACCESS_KEY: config.get('S3_SECRET_ACCESS_KEY', { infer: true }),
    }),
};

@Module({
  imports: [DatabaseModule, ThrottlingStorageModule, LotsModule],
  controllers: [VenueRecognitionController],
  providers: [
    RecognitionService,
    { provide: DRAFT_LOT_WRITER, useExisting: LotsService },
    imageStorageProvider,
    {
      provide: RECOGNITION_QUEUE,
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>): RecognitionQueue =>
        new RecognitionQueue(config.get('REDIS_URL', { infer: true })),
    },
  ],
  exports: [IMAGE_STORAGE],
})
export class RecognitionModule implements OnApplicationShutdown {
  constructor(
    @Inject(IMAGE_STORAGE) private readonly storage: ImageStoragePort,
    @Inject(RECOGNITION_QUEUE) private readonly queue: RecognitionQueue,
  ) {}

  async onApplicationShutdown(): Promise<void> {
    await this.queue.close();
    if (this.storage instanceof S3ImageStorage) this.storage.destroy();
  }
}
