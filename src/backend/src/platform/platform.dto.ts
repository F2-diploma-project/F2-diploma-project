import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsDefined,
  IsInt,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  IsTimeZone,
  Length,
  Matches,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';
import { PASSWORD_MAX, PASSWORD_MIN } from '../auth/auth.dto';
import { CreateCashierRequest, StaffResponse } from '../staff/staff.dto';
import { API_KEY_NAME_MAX, ApiKeyInfo } from './api-keys.repository';
import { PlatformVenueRecord, VenueStatus } from './venues.repository';

const NOT_BLANK = /\S/;

/** A venue's admin created by the operator: the same fields and limits as a cashier created by an admin. */
export class NewAdminRequest extends CreateCashierRequest {}

/** `ResetAdminPasswordRequest`: the new password the operator hands over to the admin. */
export class ResetPasswordRequest {
  @IsString()
  @Length(PASSWORD_MIN, PASSWORD_MAX)
  password!: string;
}

/** `SetAdminActiveRequest`: switch a venue's admin off (`false`) or back on (`true`). */
export class SetAdminActiveRequest {
  @IsBoolean()
  is_active!: boolean;
}

/** `CreateApiKeyRequest`: a name that says who uses the key. */
export class CreateApiKeyRequest {
  @IsString()
  @Length(1, API_KEY_NAME_MAX)
  @Matches(NOT_BLANK)
  name!: string;
}

/** `CreatePlatformVenueRequest` in docs/api/openapi.yaml. */
export class CreateVenueRequest {
  @IsString()
  @Length(1, 200)
  @Matches(NOT_BLANK)
  name!: string;

  @IsString()
  @Length(1, 300)
  @Matches(NOT_BLANK)
  address!: string;

  @IsNumber({ allowNaN: false, allowInfinity: false })
  @Min(-90)
  @Max(90)
  latitude!: number;

  @IsNumber({ allowNaN: false, allowInfinity: false })
  @Min(-180)
  @Max(180)
  longitude!: number;

  @IsOptional()
  @IsString()
  @IsTimeZone()
  timezone?: string;

  @IsDefined()
  @IsObject()
  @ValidateNested()
  @Type(() => NewAdminRequest)
  admin!: NewAdminRequest;
}

/** `UpdatePlatformVenueRequest`: the version the operator saw, and the fields to change (at least one). */
export class UpdateVenueRequest {
  @IsInt()
  @Min(1)
  version!: number;

  @IsOptional()
  @IsString()
  @Length(1, 200)
  @Matches(NOT_BLANK)
  name?: string;

  @IsOptional()
  @IsString()
  @Length(1, 300)
  @Matches(NOT_BLANK)
  address?: string;

  @IsOptional()
  @IsNumber({ allowNaN: false, allowInfinity: false })
  @Min(-90)
  @Max(90)
  latitude?: number;

  @IsOptional()
  @IsNumber({ allowNaN: false, allowInfinity: false })
  @Min(-180)
  @Max(180)
  longitude?: number;

  @IsOptional()
  @IsString()
  @IsTimeZone()
  timezone?: string;
}

export interface PlatformVenueResponse {
  id: string;
  name: string;
  address: string;
  latitude: number;
  longitude: number;
  timezone: string;
  status: VenueStatus;
  active_staff_count: number;
  active_lot_count: number;
  version: number;
  photo_url: string | null;
  network_id: string | null;
  created_at: string;
}

/**
 * Where the operator's app loads the photo from (with the access token). The file part of the key changes with
 * every upload, so it doubles as a cache buster.
 */
export function venuePhotoUrl(venue: PlatformVenueRecord): string | null {
  if (!venue.photoKey) return null;
  const file = venue.photoKey.slice(venue.photoKey.lastIndexOf('/') + 1).replace(/\.jpg$/, '');
  return `/v1/platform/venues/${venue.id}/photo?v=${file}`;
}

export function toPlatformVenueResponse(venue: PlatformVenueRecord): PlatformVenueResponse {
  return {
    id: venue.id,
    name: venue.name,
    address: venue.address,
    latitude: venue.latitude,
    longitude: venue.longitude,
    timezone: venue.timezone,
    status: venue.status,
    active_staff_count: venue.activeStaffCount,
    active_lot_count: venue.activeLotCount,
    version: venue.version,
    photo_url: venuePhotoUrl(venue),
    network_id: venue.networkId,
    created_at: venue.createdAt.toISOString(),
  };
}

export interface PlatformVenueDetailResponse extends PlatformVenueResponse {
  admins: StaffResponse[];
}

/** `ApiKey` schema: the key itself is never part of it. */
export interface ApiKeyResponse {
  id: string;
  name: string;
  created_at: string;
  revoked_at: string | null;
}

export function toApiKeyResponse(key: ApiKeyInfo): ApiKeyResponse {
  return {
    id: key.id,
    name: key.name,
    created_at: key.createdAt.toISOString(),
    revoked_at: key.revokedAt?.toISOString() ?? null,
  };
}
