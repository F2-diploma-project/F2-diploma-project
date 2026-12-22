import { Inject, Module, OnApplicationShutdown } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Env } from '../config/env';
import type { ImageStoragePort } from './image-storage.port';
import { S3ImageStorage } from './s3-image-storage';
import { IMAGE_STORAGE } from './storage.tokens';

/** The object storage of photos (MinIO locally), shared by recognition, venue photos and surprise lots. */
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
  providers: [imageStorageProvider],
  exports: [IMAGE_STORAGE],
})
export class StorageModule implements OnApplicationShutdown {
  constructor(@Inject(IMAGE_STORAGE) private readonly storage: ImageStoragePort) {}

  onApplicationShutdown(): void {
    if (this.storage instanceof S3ImageStorage) this.storage.destroy();
  }
}
