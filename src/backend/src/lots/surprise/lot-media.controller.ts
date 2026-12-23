import { Controller, Get, Header, Inject, Param, StreamableFile } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { Pool } from 'pg';
import { Public } from '../../auth/access-policy';
import { ApiError } from '../../common/api-error';
import { PG_POOL } from '../../database/database.module';
import type { ImageStoragePort } from '../../storage/image-storage.port';
import { IMAGE_STORAGE } from '../../storage/storage.tokens';
import { LotsService } from '../lots.service';
import { photoFileId } from '../lot-photo-url';
import { surpriseRepository } from './surprise.repository';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const FILE = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.jpg$/i;
/** Anonymous downloads per client and minute: enough for a feed screen, not for scraping the bucket. */
export const MEDIA_RATE_LIMIT = 120;

/**
 * Public photos of published surprise lots (PRD 4.4): buyers' apps load them from the B2C module's `photo_url`.
 * Only the lot's current file of a lot the feed can show; anything else, drafts included, is 404 before storage.
 */
@Controller('v1/media/lots')
@Public()
@Throttle({ default: { limit: MEDIA_RATE_LIMIT, ttl: 60_000 } })
export class LotMediaController {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(IMAGE_STORAGE) private readonly storage: ImageStoragePort,
    private readonly lots: LotsService,
  ) {}

  @Get(':lotId/:file')
  @Header('Content-Type', 'image/jpeg')
  @Header('X-Content-Type-Options', 'nosniff')
  @Header('Cache-Control', 'public, max-age=31536000, immutable')
  async photo(@Param('lotId') lotId: string, @Param('file') file: string): Promise<StreamableFile> {
    const fileId = FILE.exec(file)?.[1]?.toLowerCase();
    if (!UUID.test(lotId) || !fileId) throw ApiError.notFound();
    // Visible to the B2C module (published, venue not suspended), else LOT_NOT_FOUND like GET /v1/lots/{id}.
    // Only «not published» is a 404; a database failure stays a 500 (and is logged by the error filter).
    await this.lots.getPublished(lotId).catch((error: unknown) => {
      throw error instanceof ApiError && error.getStatus() === 404 ? ApiError.notFound() : error;
    });
    const key = await surpriseRepository.publicPhotoKeyOf(this.pool, lotId);
    if (!key || photoFileId(key) !== fileId) throw ApiError.notFound();
    const bytes = await this.storage.get(key);
    if (!bytes) throw ApiError.notFound();
    return new StreamableFile(bytes, { type: 'image/jpeg' });
  }
}
