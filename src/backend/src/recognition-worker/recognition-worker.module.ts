import { Module } from '@nestjs/common';
import type { Redis } from 'ioredis';
import { ConfigService } from '@nestjs/config';
import { WorkerEnv } from '../config/env';
import { DatabaseModule } from '../database/database.module';
import { LotsModule } from '../lots/lots.module';
import { LotsService } from '../lots/lots.service';
import { ImageStoragePort } from '../storage/image-storage.port';
import { RecognitionQueue } from '../recognition/recognition.queue';
import { DRAFT_LOT_WRITER, RECOGNITION_QUEUE } from '../recognition/recognition.tokens';
import { IMAGE_STORAGE } from '../storage/storage.tokens';
import { S3ImageStorage } from '../storage/s3-image-storage';
import { REDIS_CLIENT, RedisModule } from '../redis/redis.module';
import { BudgetedVision, RAW_VISION_PORT } from './budgeted-vision';
import { MAINTENANCE_CLOCK, MaintenanceScheduler, MaintenanceUseCase } from './maintenance.use-case';
import { DailyBudget } from './daily-budget';
import { ProcessRecognitionUseCase } from './process-recognition.use-case';
import { RecognitionConsumer } from './recognition.consumer';
import { DEFAULT_WORKER_OPTIONS, RECOGNITION_WORKER_OPTIONS } from './retry.policy';
import { createVisionPort } from './vision/vision.factory';
import { VISION_PORT, VisionPort } from './vision/vision.port';

@Module({
  imports: [DatabaseModule, LotsModule, RedisModule],
  providers: [
    ProcessRecognitionUseCase,
    RecognitionConsumer,
    MaintenanceUseCase,
    MaintenanceScheduler,
    { provide: MAINTENANCE_CLOCK, useValue: () => new Date() },
    {
      provide: RECOGNITION_QUEUE,
      inject: [ConfigService],
      useFactory: (config: ConfigService<WorkerEnv, true>): RecognitionQueue =>
        new RecognitionQueue(config.get('REDIS_URL', { infer: true })),
    },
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
          S3_SECRET_ACCESS_KEY: config.get('S3_SECRET_ACCESS_KEY', {
            infer: true,
          }),
        }),
    },
    { provide: RECOGNITION_WORKER_OPTIONS, useValue: DEFAULT_WORKER_OPTIONS },
    {
      provide: RAW_VISION_PORT,
      inject: [ConfigService],
      useFactory: (config: ConfigService<WorkerEnv, true>): VisionPort =>
        createVisionPort({
          VISION_PROVIDER: config.get('VISION_PROVIDER', { infer: true }),
          GEMINI_API_KEY: config.get('GEMINI_API_KEY', { infer: true }),
        }),
    },
    {
      provide: VISION_PORT,
      inject: [RAW_VISION_PORT, REDIS_CLIENT, ConfigService],
      useFactory: (raw: VisionPort, redis: Redis, config: ConfigService<WorkerEnv, true>): VisionPort =>
        new BudgetedVision(raw, new DailyBudget(redis, config.get('GEMINI_DAILY_LIMIT', { infer: true }))),
    },
  ],
})
export class RecognitionWorkerModule {}
