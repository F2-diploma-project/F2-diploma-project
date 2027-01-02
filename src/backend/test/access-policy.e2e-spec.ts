import { RequestMethod } from '@nestjs/common';
import { PATH_METADATA, METHOD_METADATA } from '@nestjs/common/constants';
import { DiscoveryModule, DiscoveryService, MetadataScanner, Reflector } from '@nestjs/core';
import { API_KEY_KEY, IS_PUBLIC_KEY, OWNER_KEY, ROLES_KEY } from '../src/auth/access-policy';
import { createTestApp, TestApp } from './support/test-app';

interface RouteInfo {
  route: string;
  isPublic: boolean;
  apiKey: boolean;
  owner: boolean;
  roles: string[] | undefined;
}

function collectRoutes(t: TestApp): RouteInfo[] {
  const discovery = t.app.get(DiscoveryService);
  const scanner = t.app.get(MetadataScanner);
  const reflector = t.app.get(Reflector);
  const routes: RouteInfo[] = [];

  for (const wrapper of discovery.getControllers()) {
    const instance: unknown = wrapper.instance;
    const metatype: unknown = wrapper.metatype;
    if (typeof metatype !== 'function' || typeof instance !== 'object' || instance === null) continue;
    const prototype = Object.getPrototypeOf(instance) as object;
    const controllerPath = String(Reflect.getMetadata(PATH_METADATA, metatype) ?? '');
    for (const methodName of scanner.getAllMethodNames(prototype)) {
      const handler = (prototype as Record<string, unknown>)[methodName];
      if (typeof handler !== 'function') continue;
      const method = Reflect.getMetadata(METHOD_METADATA, handler) as RequestMethod | undefined;
      if (method === undefined) continue;
      const targets = [handler, metatype];
      routes.push({
        route: `${RequestMethod[method]} /${controllerPath}/${String(Reflect.getMetadata(PATH_METADATA, handler) ?? '')}`,
        isPublic: reflector.getAllAndOverride<boolean | undefined>(IS_PUBLIC_KEY, targets) === true,
        apiKey: reflector.getAllAndOverride<boolean | undefined>(API_KEY_KEY, targets) === true,
        owner: reflector.getAllAndOverride<boolean | undefined>(OWNER_KEY, targets) === true,
        roles: reflector.getAllAndOverride<string[] | undefined>(ROLES_KEY, targets),
      });
    }
  }
  return routes;
}

describe('Access policy (deny by default)', () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await createTestApp([DiscoveryModule]);
  });

  afterAll(async () => {
    await t.close();
  });

  it('gives every registered route an explicit policy: public, B2C API key, network owner or a list of roles', () => {
    const routes = collectRoutes(t);

    expect(routes.length).toBeGreaterThan(0);
    const withoutPolicy = routes.filter(
      (r) => !r.isPublic && !r.apiKey && !r.owner && (r.roles === undefined || r.roles.length === 0),
    );
    const withTwoPolicies = routes.filter((r) => [r.isPublic, r.apiKey, r.owner, r.roles !== undefined].filter(Boolean).length > 1);
    expect(withoutPolicy.map((r) => r.route)).toEqual([]);
    expect(withTwoPolicies.map((r) => r.route)).toEqual([]);
  });

  it('matches x-required-roles of the contract for staff routes, keys B2C routes, keeps auth and health public', () => {
    const byRoute = new Map(collectRoutes(t).map((r) => [r.route.replace(/\/+/g, '/').replace(/\/$/, ''), r]));

    for (const route of ['POST /v1/auth/login', 'POST /v1/auth/refresh', 'GET /v1/health']) {
      expect({ route, isPublic: byRoute.get(route)?.isPublic }).toEqual({ route, isPublic: true });
    }
    for (const route of [
      'GET /v1/venue/staff',
      'POST /v1/venue/staff',
      'PATCH /v1/venue/staff/:staffId',
      'POST /v1/venue/staff/:staffId/anonymize',
      'POST /v1/venue/categories',
      'PATCH /v1/venue/categories/:categoryId',
      'DELETE /v1/venue/categories/:categoryId',
      'POST /v1/venue/menu-items',
      'PATCH /v1/venue/menu-items/:menuItemId',
      'DELETE /v1/venue/menu-items/:menuItemId',
      'GET /v1/venue/analytics/summary',
      'GET /v1/venue/analytics/sales-trend',
      'GET /v1/venue/analytics/sales',
      'GET /v1/venue/analytics/shift-report',
      'GET /v1/venue/analytics/export',
    ]) {
      expect({ route, roles: byRoute.get(route)?.roles }).toEqual({ route, roles: ['admin'] });
    }
    for (const route of [
      'GET /v1/venue/me',
      'GET /v1/venue/me/today',
      'GET /v1/venue/lots',
      'POST /v1/venue/lots',
      'POST /v1/venue/lots/surprise-quote',
      'PUT /v1/venue/lots/:lotId/photo',
      'GET /v1/venue/lots/:lotId/photo',
      'GET /v1/venue/lots/:lotId',
      'PATCH /v1/venue/lots/:lotId',
      'DELETE /v1/venue/lots/:lotId',
      'POST /v1/venue/lots/:lotId/publish',
      'POST /v1/venue/lots/:lotId/withdraw',
      'GET /v1/venue/categories',
      'GET /v1/venue/menu-items',
      'GET /v1/venue/menu-items/:menuItemId',
    ]) {
      expect({ route, roles: byRoute.get(route)?.roles }).toEqual({ route, roles: ['admin', 'cashier'] });
    }
    for (const route of [
      'GET /v1/platform/venues',
      'POST /v1/platform/venues',
      'GET /v1/platform/venues/:venueId',
      'PATCH /v1/platform/venues/:venueId',
      'PUT /v1/platform/venues/:venueId/photo',
      'GET /v1/platform/venues/:venueId/photo',
      'POST /v1/platform/venues/:venueId/suspend',
      'POST /v1/platform/venues/:venueId/resume',
      'POST /v1/platform/venues/:venueId/admins',
      'PATCH /v1/platform/venues/:venueId/admins/:userId',
      'POST /v1/platform/venues/:venueId/admins/:userId/password',
      'GET /v1/platform/api-keys',
      'POST /v1/platform/api-keys',
      'POST /v1/platform/api-keys/:keyId/revoke',
      'GET /v1/platform/networks',
      'POST /v1/platform/networks',
      'GET /v1/platform/networks/:networkId',
      'PATCH /v1/platform/networks/:networkId',
      'POST /v1/platform/networks/:networkId/venues',
      'DELETE /v1/platform/networks/:networkId/venues/:venueId',
      'POST /v1/platform/networks/:networkId/owners',
      'POST /v1/platform/networks/:networkId/owners/:userId/password',
      'POST /v1/platform/networks/:networkId/owners/:userId/deactivate',
    ]) {
      expect({ route, roles: byRoute.get(route)?.roles }).toEqual({ route, roles: ['operator'] });
    }
    const platformRoutes = [...byRoute.keys()].filter((route) => route.includes(' /v1/platform/'));
    expect(platformRoutes).toHaveLength(23);
    // Network owner routes (PRD 7): owner access only, no role list, nothing else.
    const ownerRoutes = [...byRoute.entries()].filter(([, info]) => info.owner).map(([route]) => route).sort();
    expect(ownerRoutes).toEqual([
      'GET /v1/network',
      'GET /v1/network/analytics/export',
      'GET /v1/network/analytics/sales',
      'GET /v1/network/analytics/summary',
      'GET /v1/network/closing-discount',
      'POST /v1/auth/switch-venue',
      'POST /v1/network/closing-discount/copy',
    ]);
    for (const route of ['GET /v1/lots/feed', 'GET /v1/lots/:lotId']) {
      expect({ route, apiKey: byRoute.get(route)?.apiKey }).toEqual({ route, apiKey: true });
    }
  });
});
