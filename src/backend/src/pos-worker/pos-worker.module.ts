import { Inject, Module, OnApplicationShutdown } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { CatalogModule } from '../catalog/catalog.module';
import { CatalogService } from '../catalog/catalog.service';
import { WorkerEnv } from '../config/env';
import { DatabaseModule } from '../database/database.module';
import { LotsModule } from '../lots/lots.module';
import { LotsService } from '../lots/lots.service';
import { PosterClient } from '../pos/poster/poster.client';
import type { PosProvider } from '../pos/pos-provider.port';
import { PosImportQueue } from '../pos/pos.queue';
import { POS_CLOCK, POS_IMPORT_QUEUE, POS_LOT_WRITER, POS_MENU_WRITER, POS_PROVIDER, TOKEN_CIPHER } from '../pos/pos.tokens';
import { SecretCipher } from '../common/secret-cipher';
import { ApplyStockWebhookUseCase } from './apply-stock-webhook.use-case';
import { ImportMenuUseCase } from './import-menu.use-case';
import { ImportStockUseCase } from './import-stock.use-case';
import { PosImportConsumer } from './pos-import.consumer';
import { PosMaintenanceScheduler, PosMaintenanceUseCase } from './pos-maintenance';

/**
 * The POS integration in the Worker process: the consumer of the `pos-import` queue, the producer for the runs of
 * the daily schedulers and the `pos-maintenance` pass.
 */
@Module({
  imports: [DatabaseModule, CatalogModule, LotsModule],
  providers: [
    ApplyStockWebhookUseCase,
    ImportMenuUseCase,
    ImportStockUseCase,
    PosImportConsumer,
    PosMaintenanceUseCase,
    PosMaintenanceScheduler,
    {
      provide: POS_IMPORT_QUEUE,
      inject: [ConfigService],
      useFactory: (config: ConfigService<WorkerEnv, true>): PosImportQueue => new PosImportQueue(config.get('REDIS_URL', { infer: true })),
    },
    { provide: POS_MENU_WRITER, useExisting: CatalogService },
    { provide: POS_LOT_WRITER, useExisting: LotsService },
    { provide: POS_CLOCK, useValue: (): Date => new Date() },
    {
      provide: POS_PROVIDER,
      inject: [ConfigService],
      useFactory: (config: ConfigService<WorkerEnv, true>): PosProvider =>
        new PosterClient(config.get('POSTER_API_BASE_URL', { infer: true })),
    },
    {
      provide: TOKEN_CIPHER,
      inject: [ConfigService],
      useFactory: (config: ConfigService<WorkerEnv, true>): SecretCipher =>
        SecretCipher.fromBase64(config.get('POS_TOKEN_ENCRYPTION_KEY', { infer: true })),
    },
  ],
})
export class PosWorkerModule implements OnApplicationShutdown {
  constructor(@Inject(POS_IMPORT_QUEUE) private readonly queue: PosImportQueue) {}

  async onApplicationShutdown(): Promise<void> {
    await this.queue.close();
  }
}
