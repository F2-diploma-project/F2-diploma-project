import { appendFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { INestApplication } from '@nestjs/common';
import Ajv2020, { ValidateFunction } from 'ajv/dist/2020';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { load } from 'js-yaml';

/**
 * Contract check: every HTTP response an e2e test receives is validated against the API descriptions —
 * docs/api/openapi.yaml (the whole B2B API) and contracts/b2c-contract.yaml (the part agreed with the B2C module).
 * A response whose path, status or body is not described in a spec is a contract violation; the afterEach hook
 * in contract-setup.ts fails the test that produced it.
 */

type SpecName = 'openapi' | 'b2c';

interface Spec {
  name: SpecName;
  file: string;
  doc: OpenApiDoc;
  routes: { template: string; pattern: RegExp }[];
}

interface OpenApiDoc {
  paths: Record<string, Record<string, { responses?: Record<string, unknown> }>>;
  [key: string]: unknown;
}

type Request = IncomingMessage & { originalUrl?: string };
type Response = ServerResponse & { send: (body?: unknown) => Response };

export interface ContractViolation {
  spec: string;
  request: string;
  status: number;
  problem: string;
}

const REPO_ROOT = join(__dirname, '..', '..', '..', '..');
const SPEC_FILES: Record<SpecName, string> = {
  openapi: join(REPO_ROOT, 'docs', 'api', 'openapi.yaml'),
  b2c: join(REPO_ROOT, 'contracts', 'b2c-contract.yaml'),
};

/** Operations checked off when a test gets a validated 2xx response; set by global-setup.ts, read by global-teardown.ts. */
export const CONTRACT_COVERAGE_FILE = process.env.CONTRACT_COVERAGE_FILE ?? join(tmpdir(), 'b2b-contract-coverage.jsonl');

const ajv = new Ajv2020({ strict: false, allErrors: true });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
ajv.addFormat('uuid', UUID);
ajv.addFormat('date-time', (value: string) => /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/.test(value) && !Number.isNaN(Date.parse(value)));
ajv.addFormat('date', /^\d{4}-\d{2}-\d{2}$/);
ajv.addFormat('uri', (value: string) => URL.canParse(value));
ajv.addFormat('password', true);
ajv.addFormat('binary', true);

function loadSpec(name: SpecName): Spec {
  const file = SPEC_FILES[name];
  const doc = load(readFileSync(file, 'utf8')) as OpenApiDoc;
  ajv.addSchema(doc, name);
  const routes = Object.keys(doc.paths).map((template) => ({
    template,
    pattern: new RegExp(`^${template.replace(/\{[^}]+\}/g, '[^/]+')}$`),
  }));
  // Literal paths first, so /v1/lots/feed is not matched by /v1/lots/{lotId}.
  routes.sort((a, b) => Number(a.template.includes('{')) - Number(b.template.includes('{')));
  return { name, file, doc, routes };
}

const specs: Spec[] = [loadSpec('openapi'), loadSpec('b2c')];
const validators = new Map<string, ValidateFunction>();
export const violations: ContractViolation[] = [];

function pointerEscape(segment: string): string {
  return segment.replace(/~/g, '~0').replace(/\//g, '~1');
}

/** Follows `$ref: '#/components/responses/X'` and returns the JSON pointer of the response object. */
function resolveResponsePointer(spec: Spec, pointer: string): { pointer: string; response: Record<string, unknown> } {
  let current = pointer;
  for (let hops = 0; hops < 5; hops += 1) {
    const value = current
      .slice(2)
      .split('/')
      .reduce<unknown>((node, seg) => (node as Record<string, unknown>)[seg.replace(/~1/g, '/').replace(/~0/g, '~')], spec.doc) as Record<string, unknown>;
    if (typeof value.$ref === 'string') {
      current = value.$ref;
      continue;
    }
    return { pointer: current, response: value };
  }
  throw new Error(`Too many $ref hops at ${pointer}`);
}

function validatorFor(spec: Spec, schemaPointer: string): ValidateFunction {
  const key = `${spec.name}${schemaPointer}`;
  let validate = validators.get(key);
  if (!validate) {
    validate = ajv.compile({ $ref: `${spec.name}${schemaPointer}` });
    validators.set(key, validate);
  }
  return validate;
}

/** Validates one response against one spec; returns the operation id when the response is described there. */
function check(spec: Spec, method: string, path: string, status: number, contentType: string, body: unknown, label: string): string | undefined {
  const route = spec.routes.find((r) => r.pattern.test(path));
  if (!route) return undefined;
  const operation = spec.doc.paths[route.template]?.[method];
  if (!operation) {
    if (status !== 404 && status !== 405) violations.push({ spec: spec.name, request: label, status, problem: 'method is not described' });
    return undefined;
  }
  const responses = operation.responses ?? {};
  const exact = String(status);
  const range = `${exact.charAt(0)}XX`;
  const statusKey = exact in responses ? exact : range in responses ? range : 'default' in responses ? 'default' : undefined;
  if (!statusKey) {
    violations.push({ spec: spec.name, request: label, status, problem: `status ${exact} is not described (described: ${Object.keys(responses).join(', ')})` });
    return undefined;
  }
  const basePointer = `#/paths/${pointerEscape(route.template)}/${method}/responses/${statusKey}`;
  const { pointer, response } = resolveResponsePointer(spec, basePointer);
  const content = response.content as Record<string, { schema?: unknown }> | undefined;
  const operationKey = `${spec.name} ${method.toUpperCase()} ${route.template}`;
  if (!content) return operationKey;
  const mediaType = Object.keys(content).find((type) => contentType.startsWith(type));
  if (!mediaType) {
    violations.push({ spec: spec.name, request: label, status, problem: `content type "${contentType}" is not described (described: ${Object.keys(content).join(', ')})` });
    return undefined;
  }
  if (!content[mediaType]?.schema || !mediaType.includes('json')) return operationKey;
  const validate = validatorFor(spec, `${pointer}/content/${pointerEscape(mediaType)}/schema`);
  if (!validate(body)) {
    const problems = (validate.errors ?? []).map((e) => `${e.instancePath || '(body)'} ${e.message ?? ''}`).join('; ');
    violations.push({ spec: spec.name, request: label, status, problem: `body does not match schema: ${problems}` });
    return undefined;
  }
  return operationKey;
}

function record(req: Request, res: Response, rawBody: unknown): void {
  const method = (req.method ?? '').toLowerCase();
  const path = (req.originalUrl ?? req.url ?? '').split('?')[0] ?? '';
  const status = res.statusCode;
  const contentType = String(res.getHeader('content-type') ?? '');
  let body: unknown = rawBody;
  if (Buffer.isBuffer(body)) body = body.toString('utf8');
  if (typeof body === 'string' && contentType.includes('json')) {
    try {
      body = JSON.parse(body);
    } catch {
      violations.push({ spec: '-', request: `${method.toUpperCase()} ${path}`, status, problem: 'body is not valid JSON' });
      return;
    }
  }
  const label = `${method.toUpperCase()} ${path}`;
  const described = specs.some((spec) => spec.routes.some((r) => r.pattern.test(path)));
  if (!described) {
    if (status !== 404) violations.push({ spec: 'openapi', request: label, status, problem: 'path is not described' });
    return;
  }
  for (const spec of specs) {
    const operationKey = check(spec, method, path, status, contentType, body, label);
    if (operationKey && status >= 200 && status < 300) appendFileSync(CONTRACT_COVERAGE_FILE, `${JSON.stringify(operationKey)}\n`);
  }
}

/** Express middleware that records every response the app sends during a test. */
export function attachContractRecorder(app: INestApplication): void {
  app.use((req: Request, res: Response, next: () => void) => {
    const send = res.send.bind(res);
    let captured: unknown;
    let seen = false;
    res.send = (body?: unknown) => {
      if (!seen) {
        seen = true;
        captured = body;
      }
      return send(body);
    };
    res.on('finish', () => { record(req, res, captured); });
    next();
  });
}
