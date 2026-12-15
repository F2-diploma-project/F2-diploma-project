import { Type } from 'class-transformer';
import {
  IsDefined,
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

export interface PlatformVenueResponse {
  id: string;
  name: string;
  address: string;
  latitude: number;
  longitude: number;
  timezone: string;
  status: VenueStatus;
  active_staff_count: number;
  created_at: string;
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
    created_at: venue.createdAt.toISOString(),
  };
}

export interface PlatformVenueDetailResponse extends PlatformVenueResponse {
  admins: StaffResponse[];
}
