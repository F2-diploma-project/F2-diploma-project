import { createParamDecorator, ExecutionContext, SetMetadata } from '@nestjs/common';
import { ApiError } from '../common/api-error';
import { HttpRequest } from '../common/http-types';

export const ROLES = ['admin', 'cashier', 'operator'] as const;
export type Role = (typeof ROLES)[number];
/** Roles of a venue's employees; the platform operator belongs to no venue. */
export type StaffRole = Exclude<Role, 'operator'>;

export const IS_PUBLIC_KEY = 'access:public';
export const ROLES_KEY = 'access:roles';
export const API_KEY_KEY = 'access:api-key';

/** A venue's employee signed in with an access token (BearerAuth in docs/api/openapi.yaml). */
export interface AuthenticatedUser {
  userId: string;
  venueId: string;
  role: StaffRole;
}

/** The platform operator signed in with an access token: no venue. */
export interface OperatorUser {
  userId: string;
  venueId: null;
  role: 'operator';
}

/** Whoever an access token belongs to. */
export type Principal = AuthenticatedUser | OperatorUser;

/** Builds the caller from stored or signed data; undefined when the role and the venue do not fit together. */
export function toPrincipal(userId: string, venueId: string | null, role: Role): Principal | undefined {
  if (role === 'operator') return venueId === null ? { userId, venueId: null, role } : undefined;
  return venueId === null ? undefined : { userId, venueId, role };
}

/** The route needs no token. Every route must be either public or limited to roles (deny by default). */
export const Public = (): MethodDecorator & ClassDecorator => SetMetadata(IS_PUBLIC_KEY, true);

/**
 * The route is for the B2C module: it takes an `X-API-Key` (ApiKeyAuth) instead of a staff token.
 * Staff tokens are not accepted there, and the key opens no other route.
 */
export const ApiKeyAuth = (): MethodDecorator & ClassDecorator => SetMetadata(API_KEY_KEY, true);

/** The route is open to the listed roles only (`x-required-roles` in the contract). */
export const Roles = (...roles: Role[]): MethodDecorator & ClassDecorator => SetMetadata(ROLES_KEY, roles);

/** The signed-in employee of a venue, set by JwtAuthGuard; anyone else is refused, even if @Roles() lets them in. */
export const CurrentUser = createParamDecorator((_data: unknown, context: ExecutionContext): AuthenticatedUser => {
  const user = context.switchToHttp().getRequest<HttpRequest>().user as Principal | undefined;
  if (!user || user.role === 'operator') throw ApiError.forbidden();
  return user;
});

/** The signed-in platform operator, set by JwtAuthGuard; anyone else is refused. */
export const CurrentOperator = createParamDecorator((_data: unknown, context: ExecutionContext): OperatorUser => {
  const user = context.switchToHttp().getRequest<HttpRequest>().user as Principal | undefined;
  if (user?.role !== 'operator') throw ApiError.forbidden();
  return user;
});
