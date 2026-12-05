import { RequestMethod } from '@nestjs/common';
import { PATH_METADATA, METHOD_METADATA } from '@nestjs/common/constants';
import { DiscoveryModule, DiscoveryService, MetadataScanner, Reflector } from '@nestjs/core';
import { IS_PUBLIC_KEY, ROLES_KEY } from '../src/auth/access-policy';
import { createTestApp, TestApp } from './support/test-app';

interface RouteInfo {
  route: string;
  isPublic: boolean;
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

  it('gives every registered route an explicit policy: public or a list of roles', () => {
    const routes = collectRoutes(t);

    expect(routes.length).toBeGreaterThan(0);
    const withoutPolicy = routes.filter((r) => !r.isPublic && (r.roles === undefined || r.roles.length === 0));
    expect(withoutPolicy.map((r) => r.route)).toEqual([]);
  });

  it('matches x-required-roles of the contract for staff routes and keeps auth and health public', () => {
    const byRoute = new Map(collectRoutes(t).map((r) => [r.route.replace(/\/+/g, '/').replace(/\/$/, ''), r]));

    for (const route of ['POST /v1/auth/login', 'POST /v1/auth/refresh', 'GET /v1/health']) {
      expect({ route, isPublic: byRoute.get(route)?.isPublic }).toEqual({ route, isPublic: true });
    }
    for (const route of [
      'GET /v1/venue/staff',
      'POST /v1/venue/staff',
      'PATCH /v1/venue/staff/:staffId',
      'POST /v1/venue/staff/:staffId/anonymize',
    ]) {
      expect({ route, roles: byRoute.get(route)?.roles }).toEqual({ route, roles: ['admin'] });
    }
    for (const route of ['GET /v1/venue/me', 'GET /v1/venue/me/today']) {
      expect({ route, roles: byRoute.get(route)?.roles }).toEqual({ route, roles: ['admin', 'cashier'] });
    }
  });
});
