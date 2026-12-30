import { randomBytes } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { Pool, PoolClient } from 'pg';
import { PasswordHasher } from '../auth/password-hasher';
import { refreshTokensRepository } from '../auth/refresh-tokens.repository';
import { ApiError } from '../common/api-error';
import { PG_POOL } from '../database/database.module';
import { isUniqueViolation, withTransaction } from '../database/transaction';
import { StaffChanges, StaffRecord, usersRepository } from '../users/users.repository';

/** Name shown in place of an anonymized employee (the real name is personal data too). */
export const ANONYMIZED_DISPLAY_NAME = 'Знеособлений працівник';

export interface NewCashier {
  login: string;
  displayName: string;
  password: string;
}

@Injectable()
export class StaffService {
  private readonly logger = new Logger('Staff');

  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    private readonly hasher: PasswordHasher,
  ) {}

  list(venueId: string, isActive: boolean | undefined): Promise<StaffRecord[]> {
    return usersRepository.listInVenue(this.pool, venueId, isActive);
  }

  async createCashier(venueId: string, cashier: NewCashier): Promise<StaffRecord> {
    const passwordHash = await this.hasher.hash(cashier.password);
    try {
      return await usersRepository.insert(this.pool, {
        venueId,
        login: cashier.login,
        displayName: cashier.displayName,
        passwordHash,
        role: 'cashier',
      });
    } catch (error) {
      if (isUniqueViolation(error)) throw ApiError.loginTaken();
      throw error;
    }
  }

  /**
   * Renames or (de)activates an account; deactivation revokes its refresh tokens in the same transaction.
   * Only a cashier can be switched off or on here: admins, the acting admin included, are managed by the
   * platform operator, so one admin cannot lock the others out (security review 2026-12-29).
   */
  async update(actorId: string, venueId: string, staffId: string, changes: StaffChanges): Promise<StaffRecord> {
    const updated = await withTransaction(this.pool, async (client) => {
      if (changes.isActive !== undefined) await this.requireCashier(client, actorId, venueId, staffId);
      const staff = await usersRepository.update(client, venueId, staffId, changes);
      if (staff && changes.isActive === false) await refreshTokensRepository.revokeAllForUser(client, staffId);
      return staff;
    });
    if (!updated) throw this.notFound(actorId, staffId);
    this.logger.log(JSON.stringify({ event: 'staff.updated', staff_id: staffId, changed_by: actorId }));
    return updated;
  }

  /** 404 for an unknown account (or another venue's), 403 FORBIDDEN for an admin. */
  private async requireCashier(db: PoolClient, actorId: string, venueId: string, staffId: string): Promise<void> {
    const staff = await usersRepository.findInVenue(db, venueId, staffId);
    if (!staff) throw this.notFound(actorId, staffId);
    if (staff.role !== 'cashier') {
      this.logger.warn(JSON.stringify({ event: 'staff.admin_change_refused', staff_id: staffId, user_id: actorId }));
      throw ApiError.forbidden();
    }
  }

  /** Another venue's id answers like a missing one, and the attempt goes to the security log. */
  private notFound(actorId: string, staffId: string): ApiError {
    this.logger.warn(JSON.stringify({ event: 'resource.not_found', resource: 'staff', id: staffId, user_id: actorId }));
    return ApiError.notFound();
  }

  /** GDPR art. 17: random login and password, neutral name, deactivated, sessions revoked. Cashiers only. */
  async anonymize(actorId: string, venueId: string, staffId: string): Promise<void> {
    const values = {
      login: `anonymized-${randomBytes(12).toString('hex')}`,
      displayName: ANONYMIZED_DISPLAY_NAME,
      passwordHash: await this.hasher.hash(randomBytes(32).toString('base64url')),
    };
    const found = await withTransaction(this.pool, async (client) => {
      await this.requireCashier(client, actorId, venueId, staffId);
      const changed = await usersRepository.anonymize(client, venueId, staffId, values);
      if (changed) await refreshTokensRepository.revokeAllForUser(client, staffId);
      return changed;
    });
    if (!found) throw this.notFound(actorId, staffId);
    this.logger.log(JSON.stringify({ event: 'staff.anonymized', staff_id: staffId, changed_by: actorId }));
  }
}
