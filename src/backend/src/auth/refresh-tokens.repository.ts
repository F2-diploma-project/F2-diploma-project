import { Role } from './access-policy';
import { Queryable } from '../users/users.repository';

export interface StoredRefreshToken {
  id: string;
  userId: string;
  familyId: string;
  expiresAt: Date;
  rotatedAt: Date | null;
  revokedAt: Date | null;
  venueId: string | null;
  role: Role;
  /** Network owners only. */
  networkId: string | null;
  /** The owner's point, if it is still in their network and working; otherwise null (all points). */
  actingVenueId: string | null;
  userIsActive: boolean;
  /** The venue is suspended by the platform operator: its staff cannot continue a session. */
  venueSuspended: boolean;
}

interface StoredRefreshTokenRow {
  id: string;
  user_id: string;
  family_id: string;
  expires_at: Date;
  rotated_at: Date | null;
  revoked_at: Date | null;
  venue_id: string | null;
  role: Role;
  network_id: string | null;
  acting_venue_id: string | null;
  is_active: boolean;
  venue_suspended: boolean;
}

/** SQL for table `refresh_tokens`; only the SHA-256 of a token is ever stored or looked up. */
export const refreshTokensRepository = {
  async insert(
    db: Queryable,
    token: { userId: string; familyId: string; tokenHash: Buffer; expiresAt: Date; actingVenueId: string | null },
  ): Promise<void> {
    await db.query(
      'INSERT INTO refresh_tokens (user_id, family_id, token_hash, expires_at, acting_venue_id) VALUES ($1, $2, $3, $4, $5)',
      [token.userId, token.familyId, token.tokenHash, token.expiresAt, token.actingVenueId],
    );
  },

  /** Locks the token row for the rest of the transaction, so two refreshes of one token cannot both win. */
  async findForUpdate(db: Queryable, tokenHash: Buffer): Promise<StoredRefreshToken | undefined> {
    const result = await db.query<StoredRefreshTokenRow>(
      `SELECT t.id, t.user_id, t.family_id, t.expires_at, t.rotated_at, t.revoked_at,
              u.venue_id, u.role, u.network_id, u.is_active AND u.anonymized_at IS NULL AS is_active,
              (v.suspended_at IS NOT NULL) AS venue_suspended, av.id AS acting_venue_id
       FROM refresh_tokens t JOIN users u ON u.id = t.user_id LEFT JOIN venues v ON v.id = u.venue_id
         LEFT JOIN venues av ON av.id = t.acting_venue_id AND av.network_id = u.network_id AND av.suspended_at IS NULL
       WHERE t.token_hash = $1
       FOR UPDATE OF t`,
      [tokenHash],
    );
    const row = result.rows[0];
    if (!row) return undefined;
    return {
      id: row.id,
      userId: row.user_id,
      familyId: row.family_id,
      expiresAt: row.expires_at,
      rotatedAt: row.rotated_at,
      revokedAt: row.revoked_at,
      venueId: row.venue_id,
      role: row.role,
      networkId: row.network_id,
      actingVenueId: row.acting_venue_id,
      userIsActive: row.is_active,
      venueSuspended: row.venue_suspended,
    };
  },

  async markRotated(db: Queryable, id: string): Promise<void> {
    await db.query('UPDATE refresh_tokens SET rotated_at = now() WHERE id = $1', [id]);
  },

  /** Revokes the tokens of a chain that are still usable (not rotated, not revoked). */
  async revokeActiveInFamily(db: Queryable, familyId: string): Promise<void> {
    await db.query(
      `UPDATE refresh_tokens SET revoked_at = now()
       WHERE family_id = $1 AND rotated_at IS NULL AND revoked_at IS NULL`,
      [familyId],
    );
  },

  /** Revokes every token of a chain; returns how many were still unrevoked. */
  async revokeFamily(db: Queryable, familyId: string): Promise<number> {
    const result = await db.query(
      'UPDATE refresh_tokens SET revoked_at = now() WHERE family_id = $1 AND revoked_at IS NULL',
      [familyId],
    );
    return result.rowCount ?? 0;
  },

  /** True when a token issued after this one in its chain has been used or revoked. */
  async successorWasUsed(db: Queryable, token: { id: string; familyId: string }): Promise<boolean> {
    // Compared in SQL: created_at has microsecond precision, a JS Date only milliseconds.
    const result = await db.query(
      `SELECT 1 FROM refresh_tokens
       WHERE family_id = $1
         AND created_at > (SELECT created_at FROM refresh_tokens WHERE id = $2)
         AND (rotated_at IS NOT NULL OR revoked_at IS NOT NULL)
       LIMIT 1`,
      [token.familyId, token.id],
    );
    return result.rowCount === 1;
  },

  /** Revokes every token of the chain that contains the token with this hash (one statement, so no race). */
  async revokeFamilyOfToken(db: Queryable, tokenHash: Buffer): Promise<void> {
    await db.query(
      `UPDATE refresh_tokens SET revoked_at = now()
       WHERE family_id = (SELECT family_id FROM refresh_tokens WHERE token_hash = $1)
         AND revoked_at IS NULL`,
      [tokenHash],
    );
  },

  async revokeAllForUser(db: Queryable, userId: string): Promise<void> {
    await db.query(
      'UPDATE refresh_tokens SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL',
      [userId],
    );
  },
};
