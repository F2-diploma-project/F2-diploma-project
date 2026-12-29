import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { OwnerContext, Principal, ROLES, Role, toPrincipal } from './access-policy';
import { refreshTokensRepository } from './refresh-tokens.repository';
import { Queryable } from '../users/users.repository';

/** Access token lifetime in seconds (≤ 15 min, SRS-NFR-SEC-01). */
export const ACCESS_TOKEN_TTL_SECONDS = 900;
/** Refresh token lifetime (≤ 7 days, SRS-NFR-SEC-01). */
export const REFRESH_TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const REFRESH_TOKEN_BYTES = 32;

export interface TokenPair {
  access_token: string;
  refresh_token: string;
  token_type: 'Bearer';
  expires_in: number;
}

interface AccessClaims {
  sub: string;
  /** null for the platform operator, who belongs to no venue. */
  venue_id: string | null;
  role: Role;
  /** Network owners only: their network; venue_id is then the point they work in (null: all points). */
  network_id?: string | null;
}

/** What a valid access token says; an owner's claims are only a hint until JwtAuthGuard checks the database. */
export type VerifiedToken = { kind: 'principal'; principal: Principal } | { kind: 'owner'; owner: OwnerContext };

export function hashRefreshToken(token: string): Buffer {
  return createHash('sha256').update(token, 'utf8').digest();
}

function isAccessClaims(value: unknown): value is AccessClaims {
  if (typeof value !== 'object' || value === null) return false;
  const claims = value as Record<string, unknown>;
  return (
    typeof claims.sub === 'string' &&
    (typeof claims.venue_id === 'string' || claims.venue_id === null) &&
    typeof claims.role === 'string' &&
    (ROLES as readonly string[]).includes(claims.role) &&
    (claims.network_id === undefined || claims.network_id === null || typeof claims.network_id === 'string')
  );
}

@Injectable()
export class TokenService {
  constructor(private readonly jwt: JwtService) {}

  /**
   * Signs an access token and stores a new refresh token of the given chain (a new chain if omitted).
   * `actingVenueId` is a network owner's point (null: all points); it is ignored for anyone else.
   */
  async issuePair(db: Queryable, user: Principal, familyId: string = randomUUID(), actingVenueId: string | null = null): Promise<TokenPair> {
    const acting = user.role === 'owner' ? actingVenueId : null;
    const claims: AccessClaims =
      user.role === 'owner'
        ? { sub: user.userId, venue_id: acting, role: 'owner', network_id: user.networkId }
        : { sub: user.userId, venue_id: user.venueId, role: user.role };
    const accessToken = await this.jwt.signAsync(claims);
    const refreshToken = randomBytes(REFRESH_TOKEN_BYTES).toString('base64url');
    await refreshTokensRepository.insert(db, {
      userId: user.userId,
      familyId,
      tokenHash: hashRefreshToken(refreshToken),
      expiresAt: new Date(Date.now() + REFRESH_TOKEN_TTL_MS),
      actingVenueId: acting,
    });
    return {
      access_token: accessToken,
      refresh_token: refreshToken,
      token_type: 'Bearer',
      expires_in: ACCESS_TOKEN_TTL_SECONDS,
    };
  }

  /** Checks signature (RS256 only) and expiry; returns undefined for any invalid token. */
  async verifyAccessToken(token: string): Promise<VerifiedToken | undefined> {
    let claims: unknown;
    try {
      claims = await this.jwt.verifyAsync(token, { algorithms: ['RS256'] });
    } catch {
      return undefined;
    }
    if (!isAccessClaims(claims)) return undefined;
    if (claims.role === 'owner') {
      if (typeof claims.network_id !== 'string') return undefined;
      return { kind: 'owner', owner: { userId: claims.sub, networkId: claims.network_id, actingVenueId: claims.venue_id } };
    }
    const principal = toPrincipal(claims.sub, claims.venue_id, claims.role, claims.network_id ?? null);
    return principal ? { kind: 'principal', principal } : undefined;
  }
}
