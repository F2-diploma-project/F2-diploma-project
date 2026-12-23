import { Inject, Module, OnApplicationShutdown } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ThrottlingStorageModule } from '../throttling/throttling-storage.module';
import { Env } from '../config/env';
import { DatabaseModule } from '../database/database.module';
import { LotsModule } from '../lots/lots.module';
import { LotsService } from '../lots/lots.service';
import { RecognitionQueue } from './recognition.queue';
import { RecognitionService } from './recognition.service';
import { DRAFT_LOT_WRITER, RECOGNITION_QUEUE } from './recognition.tokens';
import { StorageModule } from '../storage/storage.module';
import { VenueRecognitionController } from './venue-recognition.controller';

@Module({
  imports: [DatabaseModule, ThrottlingStorageModule, LotsModule, StorageModule],
  controllers: [VenueRecognitionController],
  providers: [
    RecognitionService,
    { provide: DRAFT_LOT_WRITER, useExisting: LotsService },
    {
      provide: RECOGNITION_QUEUE,
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>): RecognitionQueue =>
        new RecognitionQueue(config.get('REDIS_URL', { infer: true })),
    },
  ],
})
export class RecognitionModule implements OnApplicationShutdown {
  constructor(@Inject(RECOGNITION_QUEUE) private readonly queue: RecognitionQueue) {}

  async onApplicationShutdown(): Promise<void> {
    await this.queue.close();
  }
}
