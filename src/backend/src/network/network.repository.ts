import type { Pool, PoolClient } from 'pg';
import type { NetworkDetailResponse, NetworkListItemResponse, NetworkOwnerResponse, NetworkVenueResponse, VenueStatus } from './network.dto';

type Db = Pool | PoolClient;

interface NetworkRow {
  id: string;
  name: string;
  version: number;
  created_at: Date;
}

interface VenueRow {
  id: string;
  name: string;
  address: string;
  suspended: boolean;
}

interface OwnerRow {
  id: string;
  login: string;
  display_name: string;
  is_active: boolean;
  created_at: Date;
}

const status = (suspended: boolean): VenueStatus => (suspended ? 'suspended' : 'active');

export function toNetworkVenue(row: VenueRow): NetworkVenueResponse {
  return { id: row.id, name: row.name, address: row.address, status: status(row.suspended) };
}

function toOwner(row: OwnerRow): NetworkOwnerResponse {
  return { id: row.id, login: row.login, display_name: row.display_name, role: 'owner', is_active: row.is_active, created_at: row.created_at.toISOString() };
}

/**
 * SQL of venue networks (PRD 7). Every owner-facing query takes the network id from the checked token
 * (request.owner), never from the client. Fixed SQL text, no interpolation.
 */
export const networkRepository = {
  async list(db: Db): Promise<NetworkListItemResponse[]> {
    const result = await db.query<NetworkRow & { venues_count: number; owners_count: number }>(
      `SELECT n.id, n.name, n.version, n.created_at,
              (SELECT count(*)::int FROM venues v WHERE v.network_id = n.id) AS venues_count,
              (SELECT count(*)::int FROM users u WHERE u.network_id = n.id AND u.role = 'owner' AND u.is_active) AS owners_count
       FROM networks n ORDER BY n.created_at DESC, n.id`,
    );
    return result.rows.map((row) => ({
      id: row.id,
      name: row.name,
      version: row.version,
      venues_count: row.venues_count,
      owners_count: row.owners_count,
      created_at: row.created_at.toISOString(),
    }));
  },

  async insert(db: Db, name: string): Promise<string> {
    const result = await db.query<{ id: string }>('INSERT INTO networks (name) VALUES ($1) RETURNING id', [name]);
    const id = result.rows[0]?.id;
    if (!id) throw new Error('INSERT INTO networks returned no row');
    return id;
  },

  /** Locks the network row for the rest of the transaction; undefined when there is none. */
  async findForUpdate(db: Db, networkId: string): Promise<NetworkRow | undefined> {
    return (await db.query<NetworkRow>('SELECT id, name, version, created_at FROM networks WHERE id = $1 FOR UPDATE', [networkId])).rows[0];
  },

  async venues(db: Db, networkId: string): Promise<NetworkVenueResponse[]> {
    const result = await db.query<VenueRow>(
      `SELECT id, name, address, suspended_at IS NOT NULL AS suspended FROM venues WHERE network_id = $1 ORDER BY name, id`,
      [networkId],
    );
    return result.rows.map(toNetworkVenue);
  },

  async detail(db: Db, networkId: string): Promise<NetworkDetailResponse | undefined> {
    const network = (await db.query<NetworkRow>('SELECT id, name, version, created_at FROM networks WHERE id = $1', [networkId])).rows[0];
    if (!network) return undefined;
    const owners = await db.query<OwnerRow>(
      `SELECT id, login, display_name, is_active, created_at FROM users
       WHERE network_id = $1 AND role = 'owner' AND anonymized_at IS NULL ORDER BY created_at, id`,
      [networkId],
    );
    return {
      id: network.id,
      name: network.name,
      version: network.version,
      created_at: network.created_at.toISOString(),
      venues: await this.venues(db, networkId),
      owners: owners.rows.map(toOwner),
    };
  },

  async rename(db: Db, networkId: string, name: string, version: number): Promise<boolean> {
    const result = await db.query(
      'UPDATE networks SET name = $2, version = version + 1, updated_at = now() WHERE id = $1 AND version = $3',
      [networkId, name, version],
    );
    return result.rowCount === 1;
  },

  /** A venue joining or leaving changes what the network's cached figures cover. */
  async bumpVersion(db: Db, networkId: string): Promise<void> {
    await db.query('UPDATE networks SET version = version + 1, updated_at = now() WHERE id = $1', [networkId]);
  },

  /** The network the venue belongs to: undefined — no such venue, null — none. Locks the venue row. */
  async venueNetworkForUpdate(db: Db, venueId: string): Promise<string | null | undefined> {
    const row = (await db.query<{ network_id: string | null }>('SELECT network_id FROM venues WHERE id = $1 FOR UPDATE', [venueId])).rows[0];
    return row === undefined ? undefined : row.network_id;
  },

  async setVenueNetwork(db: Db, venueId: string, networkId: string | null): Promise<void> {
    await db.query('UPDATE venues SET network_id = $2 WHERE id = $1', [venueId, networkId]);
  },

  async insertOwner(db: Db, networkId: string, owner: { login: string; displayName: string; passwordHash: string }): Promise<NetworkOwnerResponse> {
    const result = await db.query<OwnerRow>(
      `INSERT INTO users (network_id, login, display_name, password_hash, role)
       VALUES ($1, $2, $3, $4, 'owner') RETURNING id, login, display_name, is_active, created_at`,
      [networkId, owner.login, owner.displayName, owner.passwordHash],
    );
    const row = result.rows[0];
    if (!row) throw new Error('INSERT INTO users returned no row');
    return toOwner(row);
  },

  /** New password of an active owner of this network, login lock lifted; false when there is no such owner. */
  async resetOwnerPassword(db: Db, networkId: string, userId: string, passwordHash: string): Promise<boolean> {
    const result = await db.query(
      `UPDATE users SET password_hash = $3, failed_attempts = 0, locked_until = NULL, updated_at = now()
       WHERE network_id = $1 AND id = $2 AND role = 'owner' AND is_active AND anonymized_at IS NULL`,
      [networkId, userId, passwordHash],
    );
    return result.rowCount === 1;
  },

  async deactivateOwner(db: Db, networkId: string, userId: string): Promise<NetworkOwnerResponse | undefined> {
    const result = await db.query<OwnerRow>(
      `UPDATE users SET is_active = false, updated_at = now()
       WHERE network_id = $1 AND id = $2 AND role = 'owner' AND anonymized_at IS NULL
       RETURNING id, login, display_name, is_active, created_at`,
      [networkId, userId],
    );
    const row = result.rows[0];
    return row ? toOwner(row) : undefined;
  },

  async ownerNetwork(db: Db, networkId: string): Promise<{ id: string; name: string; version: number } | undefined> {
    return (await db.query<{ id: string; name: string; version: number }>('SELECT id, name, version FROM networks WHERE id = $1', [networkId])).rows[0];
  },

  /** True when the venue is in the network (suspended or not). */
  async hasVenue(db: Db, networkId: string, venueId: string): Promise<boolean> {
    return (await db.query('SELECT 1 FROM venues WHERE id = $1 AND network_id = $2', [venueId, networkId])).rowCount === 1;
  },

  /** Locks every venue of the network in id order (no deadlock with a venue's own settings PUT). */
  async lockVenues(db: Db, networkId: string): Promise<string[]> {
    const result = await db.query<{ id: string }>('SELECT id FROM venues WHERE network_id = $1 ORDER BY id FOR UPDATE', [networkId]);
    return result.rows.map((row) => row.id);
  },
};
