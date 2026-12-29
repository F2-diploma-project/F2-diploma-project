import { Inject, Module, OnApplicationShutdown } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { CatalogModule } from '../catalog/catalog.module';
import { CatalogService } from '../catalog/catalog.service';
import { Env } from '../config/env';
import { DatabaseModule } from '../database/database.module';
import { PosterClient } from './poster/poster.client';
import { PosterWebhookController } from './poster-webhook.controller';
import { PosterWebhookService } from './poster-webhook.service';
import type { PosProvider } from './pos-provider.port';
import { PosImportQueue } from './pos.queue';
import { PosService } from './pos.service';
import { POS_CATALOG_LINK, POS_IMPORT_QUEUE, POS_PROVIDER, TOKEN_CIPHER } from './pos.tokens';
import { SecretCipher } from '../common/secret-cipher';
import { VenuePosController } from './venue-pos.controller';

/** The POS integration in the API process: connection endpoints, the Poster webhook and the producer of the `pos-import` queue. */
@Module({
  imports: [DatabaseModule, CatalogModule],
  controllers: [VenuePosController, PosterWebhookController],
  providers: [
    PosService,
    PosterWebhookService,
    { provide: POS_CATALOG_LINK, useExisting: CatalogService },
    {
      provide: POS_PROVIDER,
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>): PosProvider =>
        new PosterClient(config.get('POSTER_API_BASE_URL', { infer: true })),
    },
    {
      provide: TOKEN_CIPHER,
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>): SecretCipher =>
        SecretCipher.fromBase64(config.get('POS_TOKEN_ENCRYPTION_KEY', { infer: true })),
    },
    {
      provide: POS_IMPORT_QUEUE,
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>): PosImportQueue => new PosImportQueue(config.get('REDIS_URL', { infer: true })),
    },
  ],
})
export class PosModule implements OnApplicationShutdown {
  constructor(@Inject(POS_IMPORT_QUEUE) private readonly queue: PosImportQueue) {}

  async onApplicationShutdown(): Promise<void> {
    await this.queue.close();
  }
}
