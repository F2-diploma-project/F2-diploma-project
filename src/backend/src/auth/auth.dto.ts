import { IsString, IsUUID, Length, Matches, ValidateIf } from 'class-validator';

/** Shared limits of LoginRequest / CreateCashierRequest in docs/api/openapi.yaml. */
export const LOGIN_PATTERN = /^[A-Za-z0-9._-]+$/;
export const LOGIN_MIN = 3;
export const LOGIN_MAX = 100;
export const PASSWORD_MIN = 12;
export const PASSWORD_MAX = 128;

export class LoginRequest {
  @IsString()
  @Length(LOGIN_MIN, LOGIN_MAX)
  @Matches(LOGIN_PATTERN)
  login!: string;

  @IsString()
  @Length(PASSWORD_MIN, PASSWORD_MAX)
  password!: string;
}

export class RefreshRequest {
  @IsString()
  @Length(20, 2048)
  refresh_token!: string;
}

/** `SwitchVenueRequest`: the owner's current refresh token (rotated in its chain) and the point, or null for all points. */
export class SwitchVenueRequest extends RefreshRequest {
  @ValidateIf((_object, value) => value !== null)
  @IsUUID()
  venue_id!: string | null;
}
