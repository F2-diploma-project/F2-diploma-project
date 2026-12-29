import { Pool, PoolClient } from 'pg';
import { Role, StaffRole } from '../auth/access-policy';

export type Queryable = Pool | PoolClient;

export interface StaffRecord {
  id: string;
  venueId: string;
  login: string;
  displayName: string;
  role: Role;
  isActive: boolean;
  createdAt: Date;
}

/** Any account that can sign in: a venue's employee or the platform operator (venueId null). */
export interface LoginRecord extends Omit<StaffRecord, 'venueId'> {
  venueId: string | null;
  /** Network owners only: their network. */
  networkId: string | null;
  /** True while the account's venue is suspended by the platform operator. */
  venueSuspended: boolean;
  passwordHash: string;
  lockedUntil: Date | null;
  anonymizedAt: Date | null;
}

interface StaffRow {
  id: string;
  venue_id: string;
  login: string;
  display_name: string;
  role: Role;
  is_active: boolean;
  created_at: Date;
}

interface LoginRow extends Omit<StaffRow, 'venue_id'> {
  venue_id: string | null;
  network_id: string | null;
  venue_suspended: boolean;
  password_hash: string;
  locked_until: Date | null;
  anonymized_at: Date | null;
}

const STAFF_COLUMNS = 'id, venue_id, login, display_name, role, is_active, created_at';

/** Consecutive failed logins that lock an account, and for how long (SRS-FUN-18). */
export const MAX_FAILED_ATTEMPTS = 5;
export const LOCK_MINUTES = 15;

function toStaff(row: StaffRow): StaffRecord {
  return {
    id: row.id,
    venueId: row.venue_id,
    login: row.login,
    displayName: row.display_name,
    role: row.role,
    isActive: row.is_active,
    createdAt: row.created_at,
  };
}

export interface NewStaff {
  venueId: string;
  login: string;
  displayName: string;
  passwordHash: string;
  role: StaffRole;
}

export interface StaffChanges {
  isActive?: boolean;
  displayName?: string;
}

export interface Anonymization {
  login: string;
  displayName: string;
  passwordHash: string;
}

/** SQL for staff accounts (table `users`). Every venue-scoped method takes venue_id from the token. */
export const usersRepository = {
  async findForLogin(db: Queryable, login: string): Promise<LoginRecord | undefined> {
    const result = await db.query<LoginRow>(
      `SELECT u.id, u.venue_id, u.network_id, u.login, u.display_name, u.role, u.is_active, u.created_at,
              u.password_hash, u.locked_until, u.anonymized_at, (v.suspended_at IS NOT NULL) AS venue_suspended
       FROM users u LEFT JOIN venues v ON v.id = u.venue_id
       WHERE lower(u.login) = lower($1)`,
      [login],
    );
    const row = result.rows[0];
    if (!row) return undefined;
    return {
      id: row.id,
      venueId: row.venue_id,
      networkId: row.network_id,
      venueSuspended: row.venue_suspended,
      login: row.login,
      displayName: row.display_name,
      role: row.role,
      isActive: row.is_active,
      createdAt: row.created_at,
      passwordHash: row.password_hash,
      lockedUntil: row.locked_until,
      anonymizedAt: row.anonymized_at,
    };
  },

  /**
   * Counts a login attempt before the password is checked, in one atomic statement, so parallel
   * guesses cannot all slip past the limit. The fifth attempt in a row locks the account right away;
   * a correct password then lifts the lock (recordSuccessfulLogin).
   * Returns the end of the current lock when the account is already locked, otherwise undefined.
   */
  async reserveLoginAttempt(db: Queryable, userId: string): Promise<Date | undefined> {
    const reserved = await db.query(
      `UPDATE users SET
         locked_until = CASE WHEN failed_attempts + 1 >= $2
                             THEN now() + make_interval(mins => $3) ELSE NULL END,
         failed_attempts = CASE WHEN failed_attempts + 1 >= $2 THEN 0 ELSE failed_attempts + 1 END,
         updated_at = now()
       WHERE id = $1 AND (locked_until IS NULL OR locked_until <= now())`,
      [userId, MAX_FAILED_ATTEMPTS, LOCK_MINUTES],
    );
    if (reserved.rowCount === 1) return undefined;
    const lock = await db.query<{ locked_until: Date | null }>('SELECT locked_until FROM users WHERE id = $1', [
      userId,
    ]);
    return lock.rows[0]?.locked_until ?? new Date(Date.now() + LOCK_MINUTES * 60 * 1000);
  },

  async recordSuccessfulLogin(db: Queryable, userId: string, newPasswordHash: string | undefined): Promise<void> {
    await db.query(
      `UPDATE users SET failed_attempts = 0, locked_until = NULL,
         password_hash = COALESCE($2, password_hash), updated_at = now()
       WHERE id = $1`,
      [userId, newPasswordHash ?? null],
    );
  },

  async isActive(db: Queryable, userId: string): Promise<boolean> {
    const result = await db.query<{ is_active: boolean }>('SELECT is_active FROM users WHERE id = $1', [userId]);
    return result.rows[0]?.is_active === true;
  },

  async findInVenue(db: Queryable, venueId: string, userId: string): Promise<StaffRecord | undefined> {
    const result = await db.query<StaffRow>(
      `SELECT ${STAFF_COLUMNS} FROM users WHERE venue_id = $1 AND id = $2`,
      [venueId, userId],
    );
    const row = result.rows[0];
    return row ? toStaff(row) : undefined;
  },

  async listInVenue(db: Queryable, venueId: string, isActive: boolean | undefined): Promise<StaffRecord[]> {
    const result = await db.query<StaffRow>(
      `SELECT ${STAFF_COLUMNS} FROM users
       WHERE venue_id = $1 AND ($2::boolean IS NULL OR is_active = $2)
       ORDER BY created_at, id`,
      [venueId, isActive ?? null],
    );
    return result.rows.map(toStaff);
  },

  /** Throws the PostgreSQL unique violation when the login (case-insensitive) is taken. */
  async insert(db: Queryable, staff: NewStaff): Promise<StaffRecord> {
    const result = await db.query<StaffRow>(
      `INSERT INTO users (venue_id, login, display_name, password_hash, role)
       VALUES ($1, $2, $3, $4, $5) RETURNING ${STAFF_COLUMNS}`,
      [staff.venueId, staff.login, staff.displayName, staff.passwordHash, staff.role],
    );
    const row = result.rows[0];
    if (!row) throw new Error('INSERT INTO users returned no row');
    return toStaff(row);
  },

  /** The platform operator: an account of no venue. Throws the unique violation when the login is taken. */
  async insertOperator(db: Queryable, operator: Omit<NewStaff, 'venueId' | 'role'>): Promise<string> {
    const result = await db.query<{ id: string }>(
      `INSERT INTO users (venue_id, login, display_name, password_hash, role)
       VALUES (NULL, $1, $2, $3, 'operator') RETURNING id`,
      [operator.login, operator.displayName, operator.passwordHash],
    );
    const row = result.rows[0];
    if (!row) throw new Error('INSERT INTO users returned no row');
    return row.id;
  },

  /**
   * Sets a new password of an active, not anonymized admin of the venue and lifts any login lock.
   * False when there is no such admin.
   */
  async resetAdminPassword(db: Queryable, venueId: string, userId: string, passwordHash: string): Promise<boolean> {
    const result = await db.query(
      `UPDATE users SET password_hash = $3, failed_attempts = 0, locked_until = NULL, updated_at = now()
       WHERE venue_id = $1 AND id = $2 AND role = 'admin' AND is_active AND anonymized_at IS NULL`,
      [venueId, userId, passwordHash],
    );
    return result.rowCount === 1;
  },

  async update(
    db: Queryable,
    venueId: string,
    userId: string,
    changes: StaffChanges,
  ): Promise<StaffRecord | undefined> {
    const result = await db.query<StaffRow>(
      `UPDATE users SET
         is_active = COALESCE($3, is_active),
         display_name = COALESCE($4, display_name),
         updated_at = now()
       WHERE venue_id = $1 AND id = $2
       RETURNING ${STAFF_COLUMNS}`,
      [venueId, userId, changes.isActive ?? null, changes.displayName ?? null],
    );
    const row = result.rows[0];
    return row ? toStaff(row) : undefined;
  },

  async anonymize(db: Queryable, venueId: string, userId: string, values: Anonymization): Promise<boolean> {
    const result = await db.query(
      `UPDATE users SET
         login = $3, display_name = $4, password_hash = $5,
         is_active = false, failed_attempts = 0, locked_until = NULL,
         anonymized_at = COALESCE(anonymized_at, now()), updated_at = now()
       WHERE venue_id = $1 AND id = $2`,
      [venueId, userId, values.login, values.displayName, values.passwordHash],
    );
    return result.rowCount === 1;
  },
};
