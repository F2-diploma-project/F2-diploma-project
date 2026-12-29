import { CanActivate, ExecutionContext, Injectable, Logger } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ApiError } from '../common/api-error';
import { HttpRequest } from '../common/http-types';
import { API_KEY_KEY, IS_PUBLIC_KEY, OWNER_KEY, Principal, Role, ROLES_KEY } from './access-policy';

/**
 * Deny by default: a route passes only if it is @Public(), an @ApiKeyAuth() route called with a valid key,
 * an @OwnerAccess() route called by a network owner (either mode), or lists the caller's role in @Roles().
 */
@Injectable()
export class RolesGuard implements CanActivate {
  private readonly logger = new Logger('Auth');

  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const targets = [context.getHandler(), context.getClass()];
    if (this.reflector.getAllAndOverride<boolean | undefined>(IS_PUBLIC_KEY, targets) === true) return true;

    const request = context.switchToHttp().getRequest<HttpRequest>();
    if (this.reflector.getAllAndOverride<boolean | undefined>(API_KEY_KEY, targets) === true) {
      if (request.apiClient !== undefined) return true;
      throw ApiError.unauthorized();
    }

    if (this.reflector.getAllAndOverride<boolean | undefined>(OWNER_KEY, targets) === true && request.owner !== undefined) return true;

    const roles = this.reflector.getAllAndOverride<Role[] | undefined>(ROLES_KEY, targets) ?? [];
    const user = request.user as Principal | undefined;
    if (user && roles.includes(user.role)) return true;

    this.logger.warn(JSON.stringify({ event: 'authz.forbidden', user_id: user?.userId ?? null }));
    throw ApiError.forbidden();
  }
}
