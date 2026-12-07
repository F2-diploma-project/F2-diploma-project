import { createParamDecorator, ExecutionContext, SetMetadata } from '@nestjs/common';
import { HttpRequest } from '../common/http-types';

export const ROLES = ['admin', 'cashier'] as const;
export type Role = (typeof ROLES)[number];

export const IS_PUBLIC_KEY = 'access:public';
export const ROLES_KEY = 'access:roles';
export const API_KEY_KEY = 'access:api-key';

/** Claims of the access token (BearerAuth in docs/api/openapi.yaml). */
export interface AuthenticatedUser {
  userId: string;
  venueId: string;
  role: Role;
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

/** The signed-in employee, set by JwtAuthGuard. */
export const CurrentUser = createParamDecorator((_data: unknown, context: ExecutionContext): AuthenticatedUser => {
  const request = context.switchToHttp().getRequest<HttpRequest>();
  return request.user as AuthenticatedUser;
});
