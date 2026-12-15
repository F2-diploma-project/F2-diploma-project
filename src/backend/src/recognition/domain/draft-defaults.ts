/** 50 % of the menu price, half-up to the kopeck, at least 1 kopeck. */
export function draftPrice(menuPriceMinor: number): number {
  return Math.max(1, Math.floor((menuPriceMinor + 1) / 2));
}

export interface PickupWindow {
  startsAt: Date;
  endsAt: Date;
}

const CUTOFF_HOUR = 19;
const CLOSING_HOUR = 21;
const TWO_HOURS_MS = 2 * 60 * 60 * 1000;

interface LocalParts {
  year: number;
  month: number;
  day: number;
  hour: number;
}

function localParts(instant: Date, timeZone: string): LocalParts {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(instant);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  return { year: get('year'), month: get('month'), day: get('day'), hour: get('hour') };
}

function offsetMs(instant: Date, timeZone: string): number {
  const p = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(instant);
  const get = (type: string) => Number(p.find((x) => x.type === type)?.value);
  const asUtc = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second'));
  return asUtc - Math.floor(instant.getTime() / 1000) * 1000;
}

/** The instant at which the wall clock in `timeZone` reads y-m-d hour:00. */
function wallClockToInstant(timeZone: string, year: number, month: number, day: number, hour: number): Date {
  const naive = Date.UTC(year, month - 1, day, hour, 0, 0);
  let guess = naive - offsetMs(new Date(naive), timeZone);
  guess = naive - offsetMs(new Date(guess), timeZone);
  return new Date(guess);
}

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
