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
  created_at: Date;
}

const VENUE_SELECT = `SELECT v.id, v.name, v.address, v.latitude, v.longitude, v.timezone, v.suspended_at, v.created_at,
         (SELECT count(*)::int FROM users u WHERE u.venue_id = v.id AND u.is_active) AS active_staff_count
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
};
