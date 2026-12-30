import { randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { Pool } from 'pg';
import type { OperatorUser } from '../auth/access-policy';
import { PasswordHasher } from '../auth/password-hasher';
import { ApiError } from '../common/api-error';
import { describeError } from '../common/describe-error';
import { PG_POOL } from '../database/database.module';
import { isUniqueViolation, withTransaction } from '../database/transaction';
import { StaffRecord, usersRepository } from '../users/users.repository';
import { refreshTokensRepository } from '../auth/refresh-tokens.repository';
import { CreateVenueRequest, NewAdminRequest, UpdateVenueRequest } from './platform.dto';
import { ApiKeyInfo, apiKeysRepository, CreatedApiKey, MAX_ACTIVE_KEYS } from './api-keys.repository';
import { insertVenueAdmin, VenueNotFoundError } from './platform-setup';
import { detectImageType } from '../storage/image-signature';
import type { ImageStoragePort } from '../storage/image-storage.port';
import { IMAGE_STORAGE } from '../storage/storage.tokens';
import { ImageSanitizer } from '../storage/image-sanitizer';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Storage key of a venue photo, from two UUIDs only. Not under `venues/`: that prefix holds shop-window
 * photos that the bucket deletes after a day.
 */
function venuePhotoKey(venueId: string, fileId: string): string {
  if (!UUID.test(venueId) || !UUID.test(fileId)) throw new Error('Photo key parts must be UUIDs');
  return `venue-photos/${venueId.toLowerCase()}/${fileId.toLowerCase()}.jpg`;
}
import { PlatformVenueRecord, platformVenuesRepository, VenueChanges } from './venues.repository';

/** Fields the B2C feed shows with every lot: changing one of them must reach incremental clients. */
const FEED_FIELDS: (keyof VenueChanges)[] = ['name', 'address', 'latitude', 'longitude'];

export interface VenueDetail {
  venue: PlatformVenueRecord;
  admins: StaffRecord[];
}

/** What the platform operator does across venues. Every action that changes data goes to the security log. */
@Injectable()
export class PlatformService {
  private readonly logger = new Logger('Security');

  private readonly sanitizer = new ImageSanitizer();

  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    private readonly hasher: PasswordHasher,
    @Inject(IMAGE_STORAGE) private readonly storage: ImageStoragePort,
  ) {}

  listVenues(): Promise<PlatformVenueRecord[]> {
    return platformVenuesRepository.list(this.pool);
  }

  async getVenue(venueId: string): Promise<VenueDetail> {
    const venue = await platformVenuesRepository.find(this.pool, venueId);
    if (!venue) throw ApiError.notFound();
    const staff = await usersRepository.listInVenue(this.pool, venueId, undefined);
    return { venue, admins: staff.filter((member) => member.role === 'admin') };
  }

  /** The venue and its first admin are created together or not at all. */
  async createVenue(operator: OperatorUser, request: CreateVenueRequest): Promise<VenueDetail> {
    const passwordHash = await this.hasher.hash(request.admin.password);
    let created: { venueId: string; adminId: string };
    try {
      created = await insertVenueAdmin(
        this.pool,
        {
          name: request.name,
          address: request.address,
          latitude: request.latitude,
          longitude: request.longitude,
          timezone: request.timezone,
        },
        { login: request.admin.login, displayName: request.admin.display_name, passwordHash },
      );
    } catch (error) {
      if (isUniqueViolation(error)) throw ApiError.loginTaken();
      throw error;
    }
    this.securityEvent('platform.venue_created', operator, { venue_id: created.venueId, admin_id: created.adminId });
    return this.getVenue(created.venueId);
  }

  /**
   * Changes the venue if it is still at the version the operator saw. A change of what the B2C feed shows
   * (name, address, location) touches the published lots so clients with `updated_since` get them again.
   */
  async updateVenue(operator: OperatorUser, venueId: string, request: UpdateVenueRequest): Promise<VenueDetail> {
    const changes: VenueChanges = {};
    for (const field of ['name', 'address', 'latitude', 'longitude', 'timezone'] as const) {
      if (request[field] !== undefined) Object.assign(changes, { [field]: request[field] });
    }
    const changed = Object.keys(changes) as (keyof VenueChanges)[];
    if (changed.length === 0) throw ApiError.validation([{ field: 'body', issue: 'must change at least one field' }]);

    const result = await withTransaction(this.pool, async (client) => {
      const outcome = await platformVenuesRepository.update(client, venueId, request.version, changes);
      if (outcome !== 'missing' && outcome.outcome === 'changed' && changed.some((field) => FEED_FIELDS.includes(field))) {
        await platformVenuesRepository.touchPublishedLots(client, venueId);
      }
      return outcome;
    });
    if (result === 'missing') throw ApiError.notFound();
    if (result.outcome === 'conflict') throw ApiError.versionConflict(request.version, result.version, 'Venue');
    this.securityEvent('platform.venue_updated', operator, { venue_id: venueId, fields: changed.join(',') });
    return this.getVenue(venueId);
  }

  /**
   * Sets or replaces the venue photo. Only JPEG and PNG are taken, and only a re-encoded copy is kept:
   * at most 1024 px, JPEG, without EXIF (no location or owner data). The old file is removed afterwards.
   */
  async setVenuePhoto(operator: OperatorUser, venueId: string, photo: Buffer | undefined): Promise<VenueDetail> {
    if (!(await platformVenuesRepository.find(this.pool, venueId))) throw ApiError.notFound();
    if (!photo || detectImageType(photo) === null) throw ApiError.invalidImage();
    const cleaned = await this.sanitizer.sanitize(photo);
    if (!cleaned) throw ApiError.invalidImage();

    const key = venuePhotoKey(venueId, randomUUID());
    try {
      await this.storage.put(key, cleaned, 'image/jpeg');
    } catch (error) {
      this.logger.error(JSON.stringify({ event: 'platform.venue_photo_storage_failed', venue_id: venueId, error: describeError(error) }));
      throw ApiError.serviceUnavailable();
    }
    const previous = await withTransaction(this.pool, async (client) => {
      const locked = await platformVenuesRepository.lockPhoto(client, venueId);
      if (locked === 'missing') return locked;
      await platformVenuesRepository.setPhoto(client, venueId, key);
      return locked.photoKey;
    });
    if (previous === 'missing') {
      await this.removePhotoFile(key);
      throw ApiError.notFound();
    }
    if (previous) await this.removePhotoFile(previous);
    this.securityEvent('platform.venue_photo_set', operator, { venue_id: venueId });
    return this.getVenue(venueId);
  }

  /** The stored photo; 404 when the venue has none. */
  async getVenuePhoto(venueId: string): Promise<Buffer> {
    const venue = await platformVenuesRepository.find(this.pool, venueId);
    if (!venue?.photoKey) throw ApiError.notFound();
    const bytes = await this.storage.get(venue.photoKey);
    if (!bytes) throw ApiError.notFound();
    return bytes;
  }

  /** An old or orphaned photo file; a failure only leaves a file behind, so it is logged, not thrown. */
  private async removePhotoFile(key: string): Promise<void> {
    try {
      await this.storage.delete(key);
    } catch (error) {
      this.logger.error(JSON.stringify({ event: 'platform.venue_photo_cleanup_failed', key, error: describeError(error) }));
    }
  }

  /**
   * Suspends (full stop) or resumes a venue in one transaction. Suspending ends the staff's sessions;
   * either way the published lots are touched for the B2C feed. Repeating the current state changes nothing.
   */
  async setVenueSuspended(operator: OperatorUser, venueId: string, suspended: boolean): Promise<VenueDetail> {
    const outcome = await withTransaction(this.pool, async (client) => {
      const result = await platformVenuesRepository.setSuspended(client, venueId, suspended);
      if (result !== 'changed') return result;
      if (suspended) await platformVenuesRepository.revokeStaffSessions(client, venueId);
      await platformVenuesRepository.touchPublishedLots(client, venueId);
      return result;
    });
    if (outcome === 'missing') throw ApiError.notFound();
    if (outcome === 'changed') {
      this.securityEvent(suspended ? 'platform.venue_suspended' : 'platform.venue_resumed', operator, { venue_id: venueId });
    }
    return this.getVenue(venueId);
  }

  /** Another admin of an existing venue. */
  async addAdmin(operator: OperatorUser, venueId: string, request: NewAdminRequest): Promise<StaffRecord> {
    const passwordHash = await this.hasher.hash(request.password);
    let created: { adminId: string };
    try {
      created = await insertVenueAdmin(
        this.pool,
        { id: venueId },
        { login: request.login, displayName: request.display_name, passwordHash },
      );
    } catch (error) {
      if (error instanceof VenueNotFoundError) throw ApiError.notFound();
      if (isUniqueViolation(error)) throw ApiError.loginTaken();
      throw error;
    }
    this.securityEvent('platform.admin_created', operator, { venue_id: venueId, admin_id: created.adminId });
    const admin = await usersRepository.findInVenue(this.pool, venueId, created.adminId);
    if (!admin) throw new Error('The admin just created was not found');
    return admin;
  }

  /**
   * Replaces the password of an active admin of the venue (a forgotten password), lifts the lock and ends
   * every session of that admin. Anyone else (a cashier, another venue's admin, an inactive account) is 404.
   */
  async resetAdminPassword(operator: OperatorUser, venueId: string, userId: string, password: string): Promise<void> {
    const passwordHash = await this.hasher.hash(password);
    const done = await withTransaction(this.pool, async (client) => {
      if (!(await usersRepository.resetAdminPassword(client, venueId, userId, passwordHash))) return false;
      await refreshTokensRepository.revokeAllForUser(client, userId);
      return true;
    });
    if (!done) throw ApiError.notFound();
    this.securityEvent('platform.admin_password_reset', operator, { venue_id: venueId, admin_id: userId });
  }

  /**
   * Switches a venue's admin off or back on. Switching off ends every session at once (refresh tokens revoked here,
   * access tokens refused by JwtAuthGuard). The venue must keep an active admin: the last one gets 409. The venue's
   * admin rows are locked first, so two parallel switch-offs cannot both pass that check. A cashier, another venue's
   * admin or an anonymized account is 404.
   */
  async setAdminActive(operator: OperatorUser, venueId: string, userId: string, isActive: boolean): Promise<StaffRecord> {
    const updated = await withTransaction(this.pool, async (client) => {
      const admins = await client.query<{ id: string; is_active: boolean; anonymized_at: Date | null }>(
        `SELECT id, is_active, anonymized_at FROM users WHERE venue_id = $1 AND role = 'admin' ORDER BY id FOR UPDATE`,
        [venueId],
      );
      const target = admins.rows.find((row) => row.id === userId && row.anonymized_at === null);
      if (!target) throw ApiError.notFound();
      if (!isActive && target.is_active && admins.rows.filter((row) => row.is_active).length <= 1) throw ApiError.lastActiveAdmin();
      const staff = await usersRepository.update(client, venueId, userId, { isActive });
      if (!isActive) await refreshTokensRepository.revokeAllForUser(client, userId);
      return staff;
    });
    if (!updated) throw ApiError.notFound();
    this.securityEvent(isActive ? 'platform.admin_enabled' : 'platform.admin_disabled', operator, { venue_id: venueId, admin_id: userId });
    return updated;
  }

  listApiKeys(): Promise<ApiKeyInfo[]> {
    return apiKeysRepository.list(this.pool);
  }

  /** A new key for the buyers app; its value is returned once and never logged. */
  async createApiKey(operator: OperatorUser, name: string): Promise<CreatedApiKey> {
    const created = await apiKeysRepository.create(this.pool, name.trim());
    if (created === 'limit') throw ApiError.apiKeyLimitReached(MAX_ACTIVE_KEYS);
    this.securityEvent('platform.api_key_created', operator, { api_key_id: created.id });
    return created;
  }

  /** Revoked keys stop working on the next request; revoking twice changes nothing. */
  async revokeApiKey(operator: OperatorUser, id: string): Promise<ApiKeyInfo> {
    const outcome = await apiKeysRepository.revoke(this.pool, id);
    if (outcome === 'missing') throw ApiError.notFound();
    if (outcome === 'revoked') this.securityEvent('platform.api_key_revoked', operator, { api_key_id: id });
    const key = await apiKeysRepository.find(this.pool, id);
    if (!key) throw ApiError.notFound();
    return key;
  }

  /** Who did what to which object; never a password or a key. */
  private securityEvent(event: string, operator: OperatorUser, fields: Record<string, string>): void {
    this.logger.warn(JSON.stringify({ event, operator_id: operator.userId, ...fields }));
  }
}
