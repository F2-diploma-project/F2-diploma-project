import { Inject, Injectable, Logger } from '@nestjs/common';
import { Pool } from 'pg';
import type { OperatorUser } from '../auth/access-policy';
import { PasswordHasher } from '../auth/password-hasher';
import { ApiError } from '../common/api-error';
import { PG_POOL } from '../database/database.module';
import { isUniqueViolation, withTransaction } from '../database/transaction';
import { StaffRecord, usersRepository } from '../users/users.repository';
import { refreshTokensRepository } from '../auth/refresh-tokens.repository';
import { CreateVenueRequest, NewAdminRequest, UpdateVenueRequest } from './platform.dto';
import { ApiKeyInfo, apiKeysRepository, CreatedApiKey, MAX_ACTIVE_KEYS } from './api-keys.repository';
import { insertVenueAdmin, VenueNotFoundError } from './platform-setup';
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

  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    private readonly hasher: PasswordHasher,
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
