/**
 * «Знижка до закриття» (PRD 6): the venue's evening schedule of discounts off the menu price.
 * Pure functions; the clock is a parameter, so tests pin the time.
 */
export interface ClosingStep {
  /** Venue wall-clock time `HH:MM`. */
  startsAt: string;
  /** Whole percent off the menu price, 10–70. */
  percent: number;
}

export const CLOSING_STEPS_MAX = 3;
export const CLOSING_PERCENT_MIN = 10;
export const CLOSING_PERCENT_MAX = 70;
const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

function minutesOf(startsAt: string): number {
  const [hours, minutes] = startsAt.split(':').map(Number);
  return (hours ?? 0) * 60 + (minutes ?? 0);
}

function wallClock(now: Date, timeZone: string): { year: number; month: number; day: number; hour: number; minute: number } {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).formatToParts(now);
  const part = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  return { year: part('year'), month: part('month'), day: part('day'), hour: part('hour'), minute: part('minute') };
}

/** Minutes since local midnight in the venue time zone. */
export function localMinutes(now: Date, timeZone: string): number {
  const clock = wallClock(now, timeZone);
  return clock.hour * 60 + clock.minute;
}

/** The instant of `startsAt` on the venue's current local day (daylight saving aware). */
export function localTimeToUtc(now: Date, timeZone: string, startsAt: string): Date {
  const { year, month, day } = wallClock(now, timeZone);
  const target = minutesOf(startsAt);
  const asUtc = Date.UTC(year, month - 1, day, Math.floor(target / 60), target % 60);
  let guess = asUtc;
  // Two passes settle the zone offset, also next to a daylight saving switch.
  for (let pass = 0; pass < 2; pass += 1) {
    const clock = wallClock(new Date(guess), timeZone);
    const shown = Date.UTC(clock.year, clock.month - 1, clock.day, clock.hour, clock.minute);
    guess += asUtc - shown;
  }
  return new Date(guess);
}

function byTime(steps: readonly ClosingStep[]): ClosingStep[] {
  return [...steps].sort((a, b) => minutesOf(a.startsAt) - minutesOf(b.startsAt));
}

/** The latest step that has started by `minutes` of the local day, or null before the first one. */
export function activeStep(steps: readonly ClosingStep[], minutes: number): ClosingStep | null {
  return byTime(steps).filter((step) => minutesOf(step.startsAt) <= minutes).at(-1) ?? null;
}

export interface ClosingPriceInput {
  /** The menu price of the lot (PRD FR-CD-03). */
  referenceMinor: number;
  percent: number;
  /** «Не в збиток» floor; null when the cost is unknown. */
  floorMinor: number | null;
  currentMinor: number;
}

/** The step price off the menu price, half up, lifted to the floor, never above the current price, at least 1. */
export function closingPrice(input: ClosingPriceInput): number {
  const stepped = Math.floor((input.referenceMinor * (100 - input.percent) + 50) / 100);
  const lifted = Math.max(stepped, input.floorMinor ?? 0, 1);
  return Math.min(input.currentMinor, lifted);
}

export interface NextPriceLot {
  referenceMinor: number;
  currentMinor: number;
  floorMinor: number | null;
  pickupTo: Date;
}

/** The first later step of today that lowers the price before pickup ends, or null. */
export function nextPrice(
  steps: readonly ClosingStep[],
  now: Date,
  timeZone: string,
  lot: NextPriceLot,
): { priceMinor: number; at: Date } | null {
  const minutes = localMinutes(now, timeZone);
  for (const step of byTime(steps)) {
    if (minutesOf(step.startsAt) <= minutes) continue;
    const at = localTimeToUtc(now, timeZone, step.startsAt);
    if (at.getTime() >= lot.pickupTo.getTime()) return null;
    const priceMinor = closingPrice({ ...lot, percent: step.percent });
    if (priceMinor < lot.currentMinor) return { priceMinor, at };
  }
  return null;
}

/** Validation issues of a schedule (PRD FR-CD-02), in the API error format. */
export function stepIssues(steps: readonly ClosingStep[]): { field: string; issue: string }[] {
  const issues: { field: string; issue: string }[] = [];
  if (steps.length > CLOSING_STEPS_MAX) issues.push({ field: 'steps', issue: `must have at most ${String(CLOSING_STEPS_MAX)} steps` });
  const seen = new Set<string>();
  steps.forEach((step, index) => {
    if (!TIME_PATTERN.test(step.startsAt)) issues.push({ field: `steps[${String(index)}].starts_at`, issue: 'must be HH:MM' });
    else if (seen.has(step.startsAt)) issues.push({ field: `steps[${String(index)}].starts_at`, issue: 'must be unique' });
    seen.add(step.startsAt);
    if (!Number.isInteger(step.percent) || step.percent < CLOSING_PERCENT_MIN || step.percent > CLOSING_PERCENT_MAX) {
      issues.push({
        field: `steps[${String(index)}].percent`,
        issue: `must be a whole number ${String(CLOSING_PERCENT_MIN)}-${String(CLOSING_PERCENT_MAX)}`,
      });
    }
  });
  if (issues.length > 0) return issues;
  // A later step must give a bigger discount; reported at the later step's original position.
  const ordered = byTime(steps);
  for (let i = 1; i < ordered.length; i += 1) {
    const later = ordered[i];
    const earlier = ordered[i - 1];
    if (later && earlier && later.percent <= earlier.percent) {
      const index = Math.max(steps.indexOf(later), steps.indexOf(earlier));
      issues.push({ field: `steps[${String(index)}].percent`, issue: 'a later step must have a bigger discount' });
    }
  }
  return issues;
}
