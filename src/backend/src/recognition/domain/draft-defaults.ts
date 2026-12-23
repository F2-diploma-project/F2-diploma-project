import { localParts, wallClockToInstant } from '../../common/venue-time';

export interface PickupWindow {
  startsAt: Date;
  endsAt: Date;
}

const CUTOFF_HOUR = 19;
const CLOSING_HOUR = 21;
const TWO_HOURS_MS = 2 * 60 * 60 * 1000;

/**
 * Starts at the photo moment. Before 19:00 venue time ends today 21:00 venue time;
 * from 19:00 ends photo + 2 h (literal, also past 21:00).
 */
export function pickupWindow(photoAt: Date, timeZone: string): PickupWindow {
  const local = localParts(photoAt, timeZone);
  const endsAt =
    local.hour < CUTOFF_HOUR
      ? wallClockToInstant(timeZone, local.year, local.month, local.day, CLOSING_HOUR)
      : new Date(photoAt.getTime() + TWO_HOURS_MS);
  return { startsAt: photoAt, endsAt };
}
