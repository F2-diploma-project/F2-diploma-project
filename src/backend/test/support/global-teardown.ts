import { existsSync, readFileSync, rmSync } from 'node:fs';

/**
 * Every operation the backend implements must have at least one 2xx response validated against the contract.
 * Only checked on a full run: a filtered run (one spec file) naturally covers fewer operations.
 */
const IMPLEMENTED_OPERATIONS = [
  'openapi POST /v1/auth/login',
  'openapi POST /v1/auth/refresh',
  'openapi POST /v1/auth/logout',
  'openapi GET /v1/venue/staff',
  'openapi POST /v1/venue/staff',
  'openapi PATCH /v1/venue/staff/{staffId}',
  'openapi POST /v1/venue/staff/{staffId}/anonymize',
  'openapi GET /v1/venue/lots',
  'openapi POST /v1/venue/lots',
  'openapi GET /v1/venue/lots/{lotId}',
  'openapi PATCH /v1/venue/lots/{lotId}',
  'openapi POST /v1/venue/lots/{lotId}/publish',
  'openapi POST /v1/venue/lots/{lotId}/withdraw',
  'openapi POST /v1/venue/lots/{lotId}/unpublish',
  'openapi GET /v1/venue/categories',
  'openapi POST /v1/venue/categories',
  'openapi PATCH /v1/venue/categories/{categoryId}',
  'openapi DELETE /v1/venue/categories/{categoryId}',
  'openapi GET /v1/venue/menu-items',
  'openapi POST /v1/venue/menu-items',
  'openapi GET /v1/venue/menu-items/{menuItemId}',
  'openapi PATCH /v1/venue/menu-items/{menuItemId}',
  'openapi DELETE /v1/venue/menu-items/{menuItemId}',
  'openapi POST /v1/venue/redemptions',
  'openapi POST /v1/venue/redemptions/lookup',
  'openapi GET /v1/venue/pos-connection',
  'openapi PUT /v1/venue/pos-connection',
  'openapi DELETE /v1/venue/pos-connection',
  'openapi GET /v1/venue/pos-connection/imports',
  'openapi POST /v1/venue/pos-connection/imports',
  'openapi POST /v1/pos/poster/webhooks',
  'openapi GET /v1/venue/pricing-settings',
  'openapi PATCH /v1/venue/pricing-settings',
  'openapi GET /v1/venue/closing-discount',
  'openapi PUT /v1/venue/closing-discount',
  'openapi GET /v1/venue/me',
  'openapi GET /v1/venue/me/today',
  'openapi GET /v1/venue/analytics/summary',
  'openapi GET /v1/venue/analytics/sales-trend',
  'openapi GET /v1/venue/analytics/sales',
  'openapi GET /v1/venue/analytics/shift-report',
  'openapi GET /v1/venue/analytics/export',
  'openapi POST /v1/venue/recognition-jobs',
  'openapi GET /v1/venue/recognition-jobs/{jobId}',
  'openapi POST /v1/venue/recognition-jobs/{jobId}/items/{itemId}/review',
  'openapi GET /v1/health',
  'openapi GET /v1/lots/feed',
  'openapi GET /v1/lots/{lotId}',
  'openapi POST /v1/orders',
  'openapi GET /v1/orders/{orderId}/qr',
  'b2c GET /v1/health',
  'b2c GET /v1/lots/feed',
  'b2c GET /v1/lots/{lotId}',
  'b2c POST /v1/orders',
  'b2c GET /v1/orders/{orderId}/qr',
];

export default function globalTeardown(globalConfig: { testPathPatterns?: { patterns?: string[] }; testNamePattern?: string }): void {
  const file = process.env.CONTRACT_COVERAGE_FILE;
  if (!file) return;
  const covered = new Set(existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line) as string) : []);
  rmSync(file, { force: true });
  const filtered = (globalConfig.testPathPatterns?.patterns?.length ?? 0) > 0 || Boolean(globalConfig.testNamePattern);
  if (filtered) return;
  const missing = IMPLEMENTED_OPERATIONS.filter((op) => !covered.has(op));
  if (missing.length > 0) {
    throw new Error(`No validated success response in the e2e tests for:\n${missing.map((op) => `- ${op}`).join('\n')}`);
  }
}
