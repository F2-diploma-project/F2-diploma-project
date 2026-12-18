import { Queryable } from '../users/users.repository';

export type VenueStatus = 'active' | 'suspended';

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
  created_at: Date;
}

const VENUE_SELECT = `SELECT v.id, v.name, v.address, v.latitude, v.longitude, v.timezone, v.suspended_at, v.created_at,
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
