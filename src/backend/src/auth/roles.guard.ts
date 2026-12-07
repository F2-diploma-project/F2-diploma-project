import { CanActivate, ExecutionContext, Injectable, Logger } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ApiError } from '../common/api-error';
import { HttpRequest } from '../common/http-types';
import { AuthenticatedUser, IS_PUBLIC_KEY, Role, ROLES_KEY } from './access-policy';

/** Deny by default: a route passes only if it is @Public() or lists the caller's role in @Roles(). */
@Injectable()
export class RolesGuard implements CanActivate {
  private readonly logger = new Logger('Auth');

  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const targets = [context.getHandler(), context.getClass()];
    if (this.reflector.getAllAndOverride<boolean | undefined>(IS_PUBLIC_KEY, targets) === true) return true;

    const roles = this.reflector.getAllAndOverride<Role[] | undefined>(ROLES_KEY, targets) ?? [];
    const user = context.switchToHttp().getRequest<HttpRequest>().user as AuthenticatedUser | undefined;
    if (user && roles.includes(user.role)) return true;

    this.logger.warn(JSON.stringify({ event: 'authz.forbidden', user_id: user?.userId ?? null }));
    throw ApiError.forbidden();
  }
}
