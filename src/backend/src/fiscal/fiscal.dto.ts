import { IsBoolean, IsOptional, IsString, Length, Matches, ValidateIf } from 'class-validator';
import type { FiscalErrorCode } from './fiscal-error-codes';
import type { FiscalConnection } from './fiscal.repository';

export const LICENSE_KEY_MIN = 8;
export const LICENSE_KEY_MAX = 128;

/** PUT body: `license_key` + `pin_code` connect or replace the keys; `enabled` alone turns receipts on or off. */
export class PutFiscalConnectionRequest {
  @ValidateIf((body: PutFiscalConnectionRequest) => body.license_key !== undefined || body.pin_code !== undefined)
  @IsString()
  @Length(LICENSE_KEY_MIN, LICENSE_KEY_MAX)
  @Matches(/^\S+$/, { message: 'license_key must not contain whitespace' })
  license_key?: string;

  @ValidateIf((body: PutFiscalConnectionRequest) => body.license_key !== undefined || body.pin_code !== undefined)
  @IsString()
  @Matches(/^[0-9]{4,16}$/, { message: 'pin_code must be 4 to 16 digits' })
  pin_code?: string;

  @IsOptional()
  @IsBoolean()
  enabled?: boolean;
}

export interface FiscalConnectionResponse {
  connected: boolean;
  provider: 'checkbox' | 'fake' | null;
  enabled: boolean;
  status: 'connected' | 'error' | null;
  last_error_code: FiscalErrorCode | null;
  connected_at: string | null;
}

/** Never carries the keys, not even partly. */
export function toFiscalConnectionResponse(connection: FiscalConnection | null): FiscalConnectionResponse {
  if (!connection) {
    return { connected: false, provider: null, enabled: false, status: null, last_error_code: null, connected_at: null };
  }
  return {
    connected: true,
    provider: connection.provider,
    enabled: connection.enabled,
    status: connection.status,
    last_error_code: connection.lastErrorCode,
    connected_at: connection.connectedAt.toISOString(),
  };
}
