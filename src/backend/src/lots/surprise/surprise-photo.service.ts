import { randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { Pool } from 'pg';
import { ApiError } from '../../common/api-error';
import { describeError } from '../../common/describe-error';
import { PG_POOL } from '../../database/database.module';
import { withTransaction } from '../../database/transaction';
import { ImageSanitizer } from '../../storage/image-sanitizer';
import { detectImageType, ImageMimeType } from '../../storage/image-signature';
import type { ImageStoragePort } from '../../storage/image-storage.port';
import { IMAGE_STORAGE } from '../../storage/storage.tokens';
import { lotPhotoKey, photoFileId } from '../lot-photo-url';
import { surpriseRepository } from './surprise.repository';

/** The pack photo limit (PRD 4.13.8): 5 MB, JPEG, PNG or WebP. */
export const SURPRISE_PHOTO_MAX_BYTES = 5_242_880;
export const SURPRISE_PHOTO_TYPES: readonly ImageMimeType[] = ['image/jpeg', 'image/png', 'image/webp'];
const PHOTO_STATES = ['draft', 'active'];

/**
 * The surprise pack photo (PRD 4.4, 4.14.4: replace only, never removed by the venue). The type is read from the bytes,
 * only a re-encoded JPEG without EXIF is kept, and the key is built from UUIDs, never from the client's file name.
 */
@Injectable()
export class SurprisePhotoService {
  private readonly logger = new Logger('Lots');
  private readonly sanitizer = new ImageSanitizer();

  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(IMAGE_STORAGE) private readonly storage: ImageStoragePort,
  ) {}

  async setPhoto(userId: string, venueId: string, lotId: string, photo: Buffer | undefined): Promise<void> {
    if (!photo || detectImageType(photo, SURPRISE_PHOTO_TYPES) === null) throw ApiError.invalidImage();
    const cleaned = await this.sanitizer.sanitize(photo);
    if (!cleaned) throw ApiError.invalidImage();

    const key = lotPhotoKey(venueId, randomUUID());
    try {
      await this.storage.put(key, cleaned, 'image/jpeg');
    } catch (error) {
      this.logger.error(JSON.stringify({ event: 'lot.photo_storage_failed', lot_id: lotId, error: describeError(error) }));
      throw ApiError.serviceUnavailable();
    }

    let previous: string | null;
    try {
      previous = await withTransaction(this.pool, async (client) => {
        const lot = await surpriseRepository.lockForPhoto(client, venueId, lotId);
        if (!lot) {
          this.logger.warn(JSON.stringify({ event: 'resource.not_found', resource: 'lot', id: lotId, user_id: userId }));
          throw ApiError.notFound();
        }
        // A lot from the menu shows the menu item's photo; a surprise and a lot outside the menu have their own.
        if (lot.fromMenu) throw ApiError.invalidStateTransition(lot.status);
        if (!PHOTO_STATES.includes(lot.status)) throw ApiError.invalidStateTransition(lot.status);
        await surpriseRepository.setPhoto(client, lotId, key);
        return lot.photoKey;
      });
    } catch (error) {
      await this.removeFile(key);
      throw error;
    }
    if (previous) await this.removeFile(previous);
    this.logger.log(JSON.stringify({ event: 'lot.photo_set', lot_id: lotId, user_id: userId }));
  }

  /** The current photo; `v` must name the current file, so an old address answers 404 like a missing photo. */
  async getPhoto(venueId: string, lotId: string, version: string): Promise<Buffer> {
    const key = await surpriseRepository.photoKeyOf(this.pool, venueId, lotId);
    if (!key || photoFileId(key) !== version.toLowerCase()) throw ApiError.notFound();
    const bytes = await this.storage.get(key);
    if (!bytes) throw ApiError.notFound();
    return bytes;
  }

  /** An old or orphaned file (also of a deleted draft); a failure only leaves a file behind, so it is logged, not thrown. */
  async removeFile(key: string): Promise<void> {
    try {
      await this.storage.delete(key);
    } catch (error) {
      this.logger.error(JSON.stringify({ event: 'lot.photo_cleanup_failed', key, error: describeError(error) }));
    }
  }
}
