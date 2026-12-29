import { IsIn, IsInt, IsOptional, IsString, IsUUID, Length, Matches, Min } from 'class-validator';
import { SalesQuery, SUMMARY_PERIODS, type SummaryPeriod } from '../analytics/analytics.dto';
import type { Role } from '../auth/access-policy';

const NOT_BLANK = /\S/;
export const NETWORK_NAME_MAX = 200;

/** `NetworkNameRequest`. */
export class NetworkNameRequest {
  @IsString()
  @Length(1, NETWORK_NAME_MAX)
  @Matches(NOT_BLANK)
  name!: string;
}

export class RenameNetworkRequest extends NetworkNameRequest {
  @IsInt()
  @Min(1)
  version!: number;
}

export class AddNetworkVenueRequest {
  @IsUUID()
  venue_id!: string;
}

export class CopyClosingDiscountRequest {
  @IsUUID()
  from_venue_id!: string;
}

export class NetworkSummaryQuery {
  @IsIn(SUMMARY_PERIODS)
  period!: SummaryPeriod;
}

export class NetworkSalesQuery extends SalesQuery {
  @IsOptional()
  @IsUUID()
  venue_id?: string;
}

export type VenueStatus = 'active' | 'suspended';

export interface NetworkVenueResponse {
  id: string;
  name: string;
  address: string;
  status: VenueStatus;
}

export interface OwnerNetworkResponse {
  id: string;
  name: string;
  venues: NetworkVenueResponse[];
}

export interface NetworkListItemResponse {
  id: string;
  name: string;
  version: number;
  venues_count: number;
  owners_count: number;
  created_at: string;
}

export interface NetworkOwnerResponse {
  id: string;
  login: string;
  display_name: string;
  role: Role;
  is_active: boolean;
  created_at: string;
}

export interface NetworkDetailResponse {
  id: string;
  name: string;
  version: number;
  created_at: string;
  venues: NetworkVenueResponse[];
  owners: NetworkOwnerResponse[];
}

export interface NetworkSummaryResponse {
  period: SummaryPeriod;
  recovered_revenue_minor: number;
  saved_items_count: number;
  currency: 'UAH';
  generated_at: string;
  cached: boolean;
  venues: { venue_id: string; name: string; status: VenueStatus; recovered_revenue_minor: number; saved_items_count: number }[];
}
