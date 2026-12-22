import { IsString, Length, Matches } from 'class-validator';
import type { PosConnectionRecord } from './pos.repository';

export const ACCOUNT_MAX = 63;
export const POS_TOKEN_MAX = 200;

/** Body of `PUT /v1/venue/pos-connection` (connect, or replace the token). */
export class PutPosConnectionRequest {
  @IsString()
  @Length(1, ACCOUNT_MAX)
  @Matches(/^[a-z0-9-]+$/, { message: 'account must contain only lowercase latin letters, digits and hyphens' })
  account!: string;

  @IsString()
  @Length(1, POS_TOKEN_MAX)
  @Matches(/^\S+$/, { message: 'token must not contain whitespace' })
  token!: string;
}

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
