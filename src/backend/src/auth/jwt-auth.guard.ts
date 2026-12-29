import { CanActivate, ExecutionContext, Inject, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Pool } from 'pg';
import { ApiError } from '../common/api-error';
import { HttpRequest } from '../common/http-types';
import { PG_POOL } from '../database/database.module';
import { API_KEY_KEY, AuthenticatedUser, IS_PUBLIC_KEY, OwnerContext, OwnerUser } from './access-policy';
import { TokenService } from './token.service';

/**
 * Requires a valid `Authorization: Bearer <access token>` on every route not marked @Public() or @ApiKeyAuth().
 * An employee or operator is checked against the database on every request: the account must still be active
 * and not anonymized, and an employee's venue must be working. So a deactivated account or a suspended venue
 * stops at once, not when its access token expires (up to 15 min later).
 * A network owner is checked against the database on every request (PRD 7, FR-NET-06): active account,
 * the same network, and the point they work in still in it and working. In a point they act as its admin.
 */
@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly tokens: TokenService,
    @Inject(PG_POOL) private readonly pool: Pool,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const targets = [context.getHandler(), context.getClass()];
    if (this.reflector.getAllAndOverride<boolean | undefined>(IS_PUBLIC_KEY, targets) === true) return true;
    if (this.reflector.getAllAndOverride<boolean | undefined>(API_KEY_KEY, targets) === true) return true;

    const request = context.switchToHttp().getRequest<HttpRequest>();
    const [scheme, token] = (request.header('authorization') ?? '').split(' ');
    if (scheme !== 'Bearer' || !token) throw ApiError.unauthorized();

    const verified = await this.tokens.verifyAccessToken(token);
    if (!verified) throw ApiError.unauthorized();
    if (verified.kind === 'owner') {
      const owner = verified.owner;
      if (!(await this.ownerMayAct(owner))) throw ApiError.unauthorized();
      request.owner = owner;
      request.user =
        owner.actingVenueId === null
          ? ({ userId: owner.userId, venueId: null, role: 'owner', networkId: owner.networkId } satisfies OwnerUser)
          : ({ userId: owner.userId, venueId: owner.actingVenueId, role: 'admin' } satisfies AuthenticatedUser);
      return true;
    }
    const user = verified.principal;
    if (!(await this.accountMayAct(user.userId, user.venueId))) throw ApiError.unauthorized();
    request.user = user;
    return true;
  }

  /** One query: the account is active and not anonymized and, for an employee, its venue is not suspended. */
  private async accountMayAct(userId: string, venueId: string | null): Promise<boolean> {
    const result = await this.pool.query(
      `SELECT 1
       FROM users u
       WHERE u.id = $1 AND u.is_active AND u.anonymized_at IS NULL
         AND ($2::uuid IS NULL OR EXISTS (SELECT 1 FROM venues v WHERE v.id = $2::uuid AND v.suspended_at IS NULL))`,
      [userId, venueId],
    );
    return result.rowCount === 1;
  }

  /** One query: the owner is active in this network and, in a point, the point is in it and not suspended. */
  private async ownerMayAct(owner: OwnerContext): Promise<boolean> {
    const result = await this.pool.query<{ venue_ok: boolean }>(
      `SELECT v.id IS NOT NULL AS venue_ok
       FROM users u
         LEFT JOIN venues v ON v.id = $3::uuid AND v.network_id = u.network_id AND v.suspended_at IS NULL
       WHERE u.id = $1 AND u.role = 'owner' AND u.network_id = $2 AND u.is_active AND u.anonymized_at IS NULL`,
      [owner.userId, owner.networkId, owner.actingVenueId],
    );
    const row = result.rows[0];
    if (!row) return false;
    return owner.actingVenueId === null || row.venue_ok;
  }
}
