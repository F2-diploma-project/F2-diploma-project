import { Inject, Injectable, Logger } from '@nestjs/common';
import { Pool } from 'pg';
import { ApiError } from '../common/api-error';
import { PG_POOL } from '../database/database.module';
import { withTransaction } from '../database/transaction';
import { usersRepository } from '../users/users.repository';
import { OwnerContext, toPrincipal } from './access-policy';
import { PasswordHasher } from './password-hasher';
import { refreshTokensRepository } from './refresh-tokens.repository';
import { hashRefreshToken, TokenPair, TokenService } from './token.service';
import { UnknownLoginLockout } from './unknown-login-lockout';

/** A replayed refresh token within this window after rotation is a lost response, not an attack. */
export const ROTATION_GRACE_MS = 30_000;

type RefreshOutcome = { ok: true; pair: TokenPair } | { ok: false };

@Injectable()
export class AuthService {
  private readonly logger = new Logger('Auth');

  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    private readonly hasher: PasswordHasher,
    private readonly tokens: TokenService,
    private readonly unknownLogins: UnknownLoginLockout,
  ) {}

  async login(login: string, password: string): Promise<TokenPair> {
    const user = await usersRepository.findForLogin(this.pool, login);

    if (!user || user.anonymizedAt !== null) {
      const lockedUntil = await this.unknownLogins.registerAttempt(login);
      if (lockedUntil) throw ApiError.accountLocked(lockedUntil);
      await this.hasher.verifyAgainstDummy(password);
      this.securityEvent('auth.login_failed', { reason: 'unknown_login' });
      throw ApiError.invalidCredentials();
    }

    // The attempt is counted before the password check, for active and deactivated accounts alike.
    const lockedUntil = await usersRepository.reserveLoginAttempt(this.pool, user.id);
    if (lockedUntil) {
      this.securityEvent('auth.account_locked', { user_id: user.id });
      throw ApiError.accountLocked(lockedUntil);
    }

    const passwordMatches = await this.hasher.verify(user.passwordHash, password);
    if (!passwordMatches) {
      this.securityEvent('auth.login_failed', { reason: 'wrong_password', user_id: user.id });
      throw ApiError.invalidCredentials();
    }
    if (!user.isActive) {
      await usersRepository.recordSuccessfulLogin(this.pool, user.id, undefined);
      this.securityEvent('auth.login_failed', { reason: 'inactive', user_id: user.id });
      throw ApiError.invalidCredentials();
    }
    if (user.venueSuspended) {
      // Answered like an inactive account: the reason is for the security log, not for the caller.
      await usersRepository.recordSuccessfulLogin(this.pool, user.id, undefined);
      this.securityEvent('auth.login_failed', { reason: 'venue_suspended', user_id: user.id });
      throw ApiError.invalidCredentials();
    }

    const principal = toPrincipal(user.id, user.venueId, user.role, user.networkId);
    if (!principal) throw ApiError.invalidCredentials();

    const rehashed = this.hasher.needsRehash(user.passwordHash) ? await this.hasher.hash(password) : undefined;
    return withTransaction(this.pool, async (client) => {
      await usersRepository.recordSuccessfulLogin(client, user.id, rehashed);
      return this.tokens.issuePair(client, principal);
    });
  }

  async refresh(refreshToken: string): Promise<TokenPair> {
    const outcome = await withTransaction(this.pool, async (client): Promise<RefreshOutcome> => {
      const stored = await refreshTokensRepository.findForUpdate(client, hashRefreshToken(refreshToken));
      if (!stored || stored.expiresAt.getTime() <= Date.now()) return { ok: false };
      if (!stored.userIsActive || stored.venueSuspended) {
        await refreshTokensRepository.revokeFamily(client, stored.familyId);
        return { ok: false };
      }
      if (stored.revokedAt !== null) {
        // A revoked token while its chain is still alive means someone else continued the chain.
        if ((await refreshTokensRepository.revokeFamily(client, stored.familyId)) > 0) {
          this.securityEvent('auth.refresh_reuse_detected', { user_id: stored.userId });
        }
        return { ok: false };
      }

      if (stored.rotatedAt !== null) {
        const withinGrace = Date.now() - stored.rotatedAt.getTime() <= ROTATION_GRACE_MS;
        if (!withinGrace || (await refreshTokensRepository.successorWasUsed(client, stored))) {
          // Reuse of a replaced token: someone else may hold the chain, so the whole chain is revoked.
          await refreshTokensRepository.revokeFamily(client, stored.familyId);
          this.securityEvent('auth.refresh_reuse_detected', { user_id: stored.userId });
          return { ok: false };
        }
        // Retry after a lost response: the unused successor the client never received is replaced.
        await refreshTokensRepository.revokeActiveInFamily(client, stored.familyId);
      } else {
        await refreshTokensRepository.markRotated(client, stored.id);
      }

      const user = toPrincipal(stored.userId, stored.venueId, stored.role, stored.networkId);
      if (!user) return { ok: false };
      // An owner stays in their point while it is still theirs and working; otherwise back to all points.
      return { ok: true, pair: await this.tokens.issuePair(client, user, stored.familyId, stored.actingVenueId) };
    });

    if (!outcome.ok) throw ApiError.invalidRefreshToken();
    return outcome.pair;
  }

  /**
   * A network owner moves to one of their points (or back to all points, venue null): the current refresh token
   * is rotated within its chain, so logout still ends every mode at once (FR-NET-05). A point outside the
   * owner's network, or suspended, answers 404 like an unknown one.
   */
  async switchVenue(owner: OwnerContext, refreshToken: string, venueId: string | null): Promise<TokenPair> {
    if (venueId !== null) {
      const venue = await this.pool.query(
        'SELECT 1 FROM venues WHERE id = $1 AND network_id = $2 AND suspended_at IS NULL',
        [venueId, owner.networkId],
      );
      if (venue.rowCount !== 1) throw ApiError.notFound();
    }
    const pair = await withTransaction(this.pool, async (client): Promise<TokenPair | undefined> => {
      const stored = await refreshTokensRepository.findForUpdate(client, hashRefreshToken(refreshToken));
      const usable =
        stored !== undefined &&
        stored.userId === owner.userId &&
        stored.userIsActive &&
        stored.revokedAt === null &&
        stored.rotatedAt === null &&
        stored.expiresAt.getTime() > Date.now();
      if (!usable) return undefined;
      const user = toPrincipal(stored.userId, stored.venueId, stored.role, stored.networkId);
      if (user?.role !== 'owner' || user.networkId !== owner.networkId) return undefined;
      await refreshTokensRepository.markRotated(client, stored.id);
      return this.tokens.issuePair(client, user, stored.familyId, venueId);
    });
    if (!pair) throw ApiError.invalidRefreshToken();
    return pair;
  }

  /** Revokes every token of the chain this token belongs to; unknown or already revoked tokens are a no-op. */
  async logout(refreshToken: string): Promise<void> {
    await refreshTokensRepository.revokeFamilyOfToken(this.pool, hashRefreshToken(refreshToken));
  }

  private securityEvent(event: string, fields: Record<string, string>): void {
    this.logger.warn(JSON.stringify({ event, ...fields }));
  }
}
