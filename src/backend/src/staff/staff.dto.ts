import { Transform } from 'class-transformer';
import { IsBoolean, IsOptional, IsString, Length, Matches } from 'class-validator';
import { LOGIN_MAX, LOGIN_MIN, LOGIN_PATTERN, PASSWORD_MAX, PASSWORD_MIN } from '../auth/auth.dto';
import { Role } from '../auth/access-policy';
import { StaffRecord } from '../users/users.repository';

export const DISPLAY_NAME_MIN = 1;
export const DISPLAY_NAME_MAX = 100;

export class CreateCashierRequest {
  @IsString()
  @Length(DISPLAY_NAME_MIN, DISPLAY_NAME_MAX)
  display_name!: string;

  @IsString()
  @Length(LOGIN_MIN, LOGIN_MAX)
  @Matches(LOGIN_PATTERN)
  login!: string;

  @IsString()
  @Length(PASSWORD_MIN, PASSWORD_MAX)
  password!: string;
}

export class UpdateStaffRequest {
  @IsOptional()
  @IsBoolean()
  is_active?: boolean;

  @IsOptional()
  @IsString()
  @Length(DISPLAY_NAME_MIN, DISPLAY_NAME_MAX)
  display_name?: string;
}

export class ListStaffQuery {
  @IsOptional()
  @Transform(({ value }: { value: unknown }) => {
    if (value === 'true') return true;
    if (value === 'false') return false;
    return value;
  })
  @IsBoolean()
  is_active?: boolean;
}

/** `Staff` schema of the contract; built explicitly so internal columns never leak into a response. */
export interface StaffResponse {
  id: string;
  login: string;
  display_name: string;
  role: Role;
  is_active: boolean;
  created_at: string;
}

export function toStaffResponse(staff: StaffRecord): StaffResponse {
  return {
    id: staff.id,
    login: staff.login,
    display_name: staff.displayName,
    role: staff.role,
    is_active: staff.isActive,
    created_at: staff.createdAt.toISOString(),
  };
}
