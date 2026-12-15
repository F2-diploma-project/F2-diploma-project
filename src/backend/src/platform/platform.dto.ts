import { PlatformVenueRecord, VenueStatus } from './venues.repository';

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
