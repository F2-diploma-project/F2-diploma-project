import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { CatalogModule } from '../catalog/catalog.module';
import { CatalogService } from '../catalog/catalog.service';
import { WorkerEnv } from '../config/env';
import { DatabaseModule } from '../database/database.module';
import { PosterClient } from '../pos/poster/poster.client';
import type { PosProvider } from '../pos/pos-provider.port';
import { POS_MENU_WRITER, POS_PROVIDER, TOKEN_CIPHER } from '../pos/pos.tokens';
import { TokenCipher } from '../pos/token-cipher';
import { ImportMenuUseCase } from './import-menu.use-case';
import { PosImportConsumer } from './pos-import.consumer';

/** The POS integration in the Worker process: the consumer of the `pos-import` queue. */
@Module({
  imports: [DatabaseModule, CatalogModule],
  providers: [
    ImportMenuUseCase,
    PosImportConsumer,
    { provide: POS_MENU_WRITER, useExisting: CatalogService },
    {
      provide: POS_PROVIDER,
      inject: [ConfigService],
      useFactory: (config: ConfigService<WorkerEnv, true>): PosProvider =>
        new PosterClient(config.get('POSTER_API_BASE_URL', { infer: true })),
    },
    {
      provide: TOKEN_CIPHER,
      inject: [ConfigService],
      useFactory: (config: ConfigService<WorkerEnv, true>): TokenCipher =>
        TokenCipher.fromBase64(config.get('POS_TOKEN_ENCRYPTION_KEY', { infer: true })),
    },
  ],
})
export class PosWorkerModule {}
