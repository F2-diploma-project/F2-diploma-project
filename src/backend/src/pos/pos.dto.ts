import { Transform } from 'class-transformer';
import { IsBoolean, IsString, Length, Matches, ValidateIf } from 'class-validator';
import type { PosConnectionRecord, PosImportRunRecord } from './pos.repository';

export const ACCOUNT_MAX = 63;
export const POS_TOKEN_MAX = 200;

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const TIME_MESSAGE = 'must be a time HH:MM (00:00-23:59)';
const present = (_: object, value: unknown): boolean => value !== undefined;

/**
 * The Poster account name from what the admin typed: the name itself or the whole address of the account
 * (`https://cafe.joinposter.com/`). Trims, lowercases, drops the scheme, trailing slashes and `.joinposter.com`;
 * the result is still validated as `^[a-z0-9-]+$`. A non-string is returned as is (and fails validation).
 */
export function normalizePosterAccount(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  return value
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/\/+$/, '')
    .replace(/\.joinposter\.com$/, '');
}

/**
 * Body of `PUT /v1/venue/pos-connection`: either a key (`account` + `token`: connect, or replace the key) or
 * settings (`import_time`, `pickup_from`, `pickup_to`, `publish_immediately`), never both. A given field may not be null.
 */
export class PutPosConnectionRequest {
  @ValidateIf((body: PutPosConnectionRequest) => body.account !== undefined || body.token !== undefined)
  @Transform(({ value }: { value: unknown }) => normalizePosterAccount(value))
  @IsString()
  @Length(1, ACCOUNT_MAX)
  @Matches(/^[a-z0-9-]+$/, { message: 'account must contain only lowercase latin letters, digits and hyphens' })
  account?: string;

  @ValidateIf((body: PutPosConnectionRequest) => body.account !== undefined || body.token !== undefined)
  @IsString()
  @Length(1, POS_TOKEN_MAX)
  @Matches(/^\S+$/, { message: 'token must not contain whitespace' })
  token?: string;

  @ValidateIf(present)
  @IsString()
  @Matches(TIME, { message: `import_time ${TIME_MESSAGE}` })
  import_time?: string;

  @ValidateIf(present)
  @IsString()
  @Matches(TIME, { message: `pickup_from ${TIME_MESSAGE}` })
  pickup_from?: string;

  @ValidateIf(present)
  @IsString()
  @Matches(TIME, { message: `pickup_to ${TIME_MESSAGE}` })
  pickup_to?: string;

  @ValidateIf(present)
  @IsBoolean()
  publish_immediately?: boolean;
}

export const SETTINGS_FIELDS = ['import_time', 'pickup_from', 'pickup_to', 'publish_immediately'] as const;

/** `PosConnection` schema of docs/api/openapi.yaml; built explicitly so the token columns never leak. */
export interface PosConnectionResponse {
  provider: string;
  account: string;
  status: string;
  import_time: string | null;
  pickup_from: string | null;
  pickup_to: string | null;
  publish_immediately: boolean;
  last_error_code: string | null;
  last_error_at: string | null;
  last_success_at: string | null;
  last_failed_run_id: string | null;
  last_warning_run_id: string | null;
  version: number;
  created_at: string;
  updated_at: string;
}

const iso = (value: Date | null): string | null => (value === null ? null : value.toISOString());

export function toPosConnectionResponse(connection: PosConnectionRecord): PosConnectionResponse {
  return {
    provider: connection.provider,
    account: connection.account,
    status: connection.status,
    import_time: connection.importTime,
    pickup_from: connection.pickupFrom,
    pickup_to: connection.pickupTo,
    publish_immediately: connection.publishImmediately,
    last_error_code: connection.lastErrorCode,
    last_error_at: iso(connection.lastErrorAt),
    last_success_at: iso(connection.lastSuccessAt),
    last_failed_run_id: connection.lastFailedRunId,
    last_warning_run_id: connection.lastWarningRunId,
    version: connection.version,
    created_at: connection.createdAt.toISOString(),
    updated_at: connection.updatedAt.toISOString(),
  };
}

/** Error codes the journal may show (fixed list): anything else is shown as `internal_error`. */
const ERROR_CODES = new Set(['token_rejected', 'pos_unavailable', 'internal_error']);
/** Warning codes the journal may show; anything else is not shown. */
const WARNING_CODES = new Set(['discrepancy', 'floor_above_menu', 'pickup_window_passed']);

/** `PosImportRun` schema of docs/api/openapi.yaml. */
export interface PosImportRunResponse {
  id: string;
  kind: string;
  trigger: string;
  status: string;
  created: number;
  updated: number;
  skipped: number;
  floor_applied: number;
  error_code: string | null;
  warning_code: string | null;
  created_at: string;
  started_at: string | null;
  finished_at: string | null;
}

export function toPosImportRunResponse(run: PosImportRunRecord): PosImportRunResponse {
  return {
    id: run.id,
    kind: run.kind,
    trigger: run.trigger,
    status: run.status,
    created: run.created,
    updated: run.updated,
    skipped: run.skipped,
    floor_applied: run.floorApplied,
    error_code: run.errorCode === null ? null : ERROR_CODES.has(run.errorCode) ? run.errorCode : 'internal_error',
    warning_code: run.warningCode !== null && WARNING_CODES.has(run.warningCode) ? run.warningCode : null,
    created_at: run.createdAt.toISOString(),
    started_at: iso(run.startedAt),
    finished_at: iso(run.finishedAt),
  };
}
