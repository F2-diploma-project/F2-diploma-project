import { createParamDecorator, ExecutionContext, SetMetadata } from '@nestjs/common';
import { ApiError } from '../common/api-error';
import { HttpRequest } from '../common/http-types';
import type { ApiClient } from './api-keys';

export const ROLES = ['admin', 'cashier', 'operator', 'owner'] as const;
export type Role = (typeof ROLES)[number];
/** Roles of a venue's employees; the platform operator and network owners belong to no venue. */
export type StaffRole = 'admin' | 'cashier';

export const IS_PUBLIC_KEY = 'access:public';
export const ROLES_KEY = 'access:roles';
export const API_KEY_KEY = 'access:api-key';
export const OWNER_KEY = 'access:owner';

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

/** A network owner in the «all points» mode: no venue, only the network routes. */
export interface OwnerUser {
  userId: string;
  venueId: null;
  role: 'owner';
  networkId: string;
}

/** Whoever an access token belongs to. */
export type Principal = AuthenticatedUser | OperatorUser | OwnerUser;

/**
 * A signed-in network owner, set by JwtAuthGuard after checking the database on every request.
 * `actingVenueId` is the point they work in as its admin (request.user is then that admin), null for all points.
 */
export interface OwnerContext {
  userId: string;
  networkId: string;
  actingVenueId: string | null;
}

/** Builds the caller from stored or signed data; undefined when the role, venue and network do not fit together. */
export function toPrincipal(userId: string, venueId: string | null, role: Role, networkId: string | null = null): Principal | undefined {
  switch (role) {
    case 'operator':
      return venueId === null && networkId === null ? { userId, venueId: null, role } : undefined;
    case 'owner':
      return venueId === null && networkId !== null ? { userId, venueId: null, role, networkId } : undefined;
    case 'admin':
    case 'cashier':
      return venueId !== null && networkId === null ? { userId, venueId, role } : undefined;
  }
}

/** The route needs no token. Every route must be either public or limited to roles (deny by default). */
export const Public = (): MethodDecorator & ClassDecorator => SetMetadata(IS_PUBLIC_KEY, true);

/**
 * The route is for the B2C module: it takes an `X-API-Key` (ApiKeyAuth) instead of a staff token.
 * Staff tokens are not accepted there, and the key opens no other route.
 */
export const ApiKeyAuth = (): MethodDecorator & ClassDecorator => SetMetadata(API_KEY_KEY, true);

/** The route is for network owners, in either mode (all points or a point); checked against `request.owner`. */
export const OwnerAccess = (): MethodDecorator & ClassDecorator => SetMetadata(OWNER_KEY, true);

/** The route is open to the listed roles only (`x-required-roles` in the contract). */
export const Roles = (...roles: Role[]): MethodDecorator & ClassDecorator => SetMetadata(ROLES_KEY, roles);

/** The signed-in employee of a venue, set by JwtAuthGuard; anyone else is refused, even if @Roles() lets them in. */
export const CurrentUser = createParamDecorator((_data: unknown, context: ExecutionContext): AuthenticatedUser => {
  const user = context.switchToHttp().getRequest<HttpRequest>().user as Principal | undefined;
  if (!user || user.role === 'operator' || user.role === 'owner') throw ApiError.forbidden();
  return user;
});

/** The B2C API key of the request, set by ApiKeyGuard on `@ApiKeyAuth()` routes. */
export const CurrentApiClient = createParamDecorator((_data: unknown, context: ExecutionContext): ApiClient => {
  const client = context.switchToHttp().getRequest<HttpRequest>().apiClient as ApiClient | undefined;
  if (!client) throw ApiError.unauthorized();
  return client;
});

/** The signed-in platform operator, set by JwtAuthGuard; anyone else is refused. */
export const CurrentOperator = createParamDecorator((_data: unknown, context: ExecutionContext): OperatorUser => {
  const user = context.switchToHttp().getRequest<HttpRequest>().user as Principal | undefined;
  if (user?.role !== 'operator') throw ApiError.forbidden();
  return user;
});

/** The signed-in network owner (either mode), set by JwtAuthGuard; anyone else is refused. */
export const CurrentOwner = createParamDecorator((_data: unknown, context: ExecutionContext): OwnerContext => {
  const owner = context.switchToHttp().getRequest<HttpRequest>().owner as OwnerContext | undefined;
  if (!owner) throw ApiError.forbidden();
  return owner;
});
