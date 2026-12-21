import { CanActivate, ExecutionContext, Inject, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Pool } from 'pg';
import { ApiError } from '../common/api-error';
import { HttpRequest } from '../common/http-types';
import { PG_POOL } from '../database/database.module';
import { API_KEY_KEY, IS_PUBLIC_KEY } from './access-policy';
import { TokenService } from './token.service';

/**
 * Requires a valid `Authorization: Bearer <access token>` on every route not marked @Public() or @ApiKeyAuth().
 * A venue's employee also needs the venue to be working: once the platform operator suspends it,
 * tokens issued before stop working at once, not when they expire (up to 15 min later).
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

    const user = await this.tokens.verifyAccessToken(token);
    if (!user) throw ApiError.unauthorized();
    if (user.venueId !== null && !(await this.venueIsWorking(user.venueId))) throw ApiError.unauthorized();
    request.user = user;
    return true;
  }

  private async venueIsWorking(venueId: string): Promise<boolean> {
    const result = await this.pool.query('SELECT 1 FROM venues WHERE id = $1 AND suspended_at IS NULL', [venueId]);
    return result.rowCount === 1;
  }
}
