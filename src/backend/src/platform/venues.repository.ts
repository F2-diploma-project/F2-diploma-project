import { Queryable } from '../users/users.repository';

export type VenueStatus = 'active' | 'suspended';

/** Fields the operator may change; an absent field stays as it is. */
export interface VenueChanges {
  name?: string;
  address?: string;
  latitude?: number;
  longitude?: number;
  timezone?: string;
}

export interface PlatformVenueRecord {
  id: string;
  name: string;
  address: string;
  latitude: number;
  longitude: number;
  timezone: string;
  status: VenueStatus;
  activeStaffCount: number;
  /** Published lots still open for pickup: a number only, the operator never reads the lots. */
  activeLotCount: number;
  version: number;
  /** Storage key of the cleaned photo; null when the venue has none. */
  photoKey: string | null;
  /** The venue network it belongs to (PRD 7); null when none. */
  networkId: string | null;
  createdAt: Date;
}

interface PlatformVenueRow {
  id: string;
  name: string;
  address: string;
  latitude: string;
  longitude: string;
  timezone: string;
  suspended_at: Date | null;
  active_staff_count: number;
  active_lot_count: number;
  version: number;
  photo_key: string | null;
  network_id: string | null;
  created_at: Date;
}

const VENUE_SELECT = `SELECT v.id, v.name, v.address, v.latitude, v.longitude, v.timezone, v.suspended_at, v.version, v.photo_key, v.network_id, v.created_at,
         (SELECT count(*)::int FROM users u WHERE u.venue_id = v.id AND u.is_active) AS active_staff_count,
         (SELECT count(*)::int FROM lots l
           WHERE l.venue_id = v.id AND l.status = 'active' AND l.pickup_to > now()) AS active_lot_count
       FROM venues v`;

function toRecord(row: PlatformVenueRow): PlatformVenueRecord {
  return {
    id: row.id,
    name: row.name,
    address: row.address,
    latitude: Number(row.latitude),
    longitude: Number(row.longitude),
    timezone: row.timezone,
    status: row.suspended_at === null ? 'active' : 'suspended',
    activeStaffCount: row.active_staff_count,
    activeLotCount: row.active_lot_count,
    version: row.version,
    photoKey: row.photo_key,
    networkId: row.network_id,
    createdAt: row.created_at,
  };
}

/** SQL over every venue, for the platform operator only (never reachable from a venue's token). */
export const platformVenuesRepository = {
  async list(db: Queryable): Promise<PlatformVenueRecord[]> {
    const result = await db.query<PlatformVenueRow>(`${VENUE_SELECT} ORDER BY v.created_at DESC, v.id`);
    return result.rows.map(toRecord);
  },

  async find(db: Queryable, venueId: string): Promise<PlatformVenueRecord | undefined> {
    const result = await db.query<PlatformVenueRow>(`${VENUE_SELECT} WHERE v.id = $1`, [venueId]);
    const row = result.rows[0];
    return row ? toRecord(row) : undefined;
  },

  /**
   * Sets or lifts the suspension, locking the venue row. 'unchanged' when it already was in that state,
   * 'missing' when there is no such venue.
   */
  async setSuspended(db: Queryable, venueId: string, suspended: boolean): Promise<'changed' | 'unchanged' | 'missing'> {
    const current = await db.query<{ suspended: boolean }>(
      'SELECT (suspended_at IS NOT NULL) AS suspended FROM venues WHERE id = $1 FOR UPDATE',
      [venueId],
    );
    const row = current.rows[0];
    if (!row) return 'missing';
    if (row.suspended === suspended) return 'unchanged';
    await db.query(
      `UPDATE venues SET suspended_at = CASE WHEN $2 THEN now() ELSE NULL END, updated_at = now() WHERE id = $1`,
      [venueId, suspended],
    );
    return 'changed';
  },

  /**
   * Changes the given fields if the venue is still at `version`, bumping it. 'missing' when there is no
   * such venue, otherwise the version found (equal to `version` + 1 after a change, the stale one's
   * actual version otherwise).
   */
  async update(
    db: Queryable,
    venueId: string,
    version: number,
    changes: VenueChanges,
  ): Promise<{ outcome: 'changed' | 'conflict'; version: number } | 'missing'> {
    const current = await db.query<{ version: number }>('SELECT version FROM venues WHERE id = $1 FOR UPDATE', [venueId]);
    const row = current.rows[0];
    if (!row) return 'missing';
    if (row.version !== version) return { outcome: 'conflict', version: row.version };
    await db.query(
      `UPDATE venues SET name = COALESCE($3, name), address = COALESCE($4, address),
         latitude = COALESCE($5, latitude), longitude = COALESCE($6, longitude), timezone = COALESCE($7, timezone),
         version = version + 1, updated_at = now()
       WHERE id = $1 AND version = $2`,
      [
        venueId,
        version,
        changes.name ?? null,
        changes.address ?? null,
        changes.latitude ?? null,
        changes.longitude ?? null,
        changes.timezone ?? null,
      ],
    );
    return { outcome: 'changed', version: version + 1 };
  },

  /** Locks the venue row and returns its current photo key; 'missing' when there is no such venue. */
  async lockPhoto(db: Queryable, venueId: string): Promise<{ photoKey: string | null } | 'missing'> {
    const result = await db.query<{ photo_key: string | null }>('SELECT photo_key FROM venues WHERE id = $1 FOR UPDATE', [venueId]);
    const row = result.rows[0];
    return row ? { photoKey: row.photo_key } : 'missing';
  },

  async setPhoto(db: Queryable, venueId: string, photoKey: string): Promise<void> {
    await db.query('UPDATE venues SET photo_key = $2, updated_at = now() WHERE id = $1', [venueId, photoKey]);
  },

  /** Ends every session of the venue's staff. */
  async revokeStaffSessions(db: Queryable, venueId: string): Promise<void> {
    await db.query(
      `UPDATE refresh_tokens SET revoked_at = now()
       WHERE revoked_at IS NULL AND user_id IN (SELECT id FROM users WHERE venue_id = $1)`,
      [venueId],
    );
  },

  /**
   * Marks the venue's published lots as changed, so B2C clients that read the feed by `updated_since`
   * learn that they are hidden (or back). Drafts are never in the feed and stay untouched.
   */
  async touchPublishedLots(db: Queryable, venueId: string): Promise<void> {
    await db.query(`UPDATE lots SET updated_at = now() WHERE venue_id = $1 AND status <> 'draft'`, [venueId]);
  },
};
