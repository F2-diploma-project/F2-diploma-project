import { ApiError } from '../common/api-error';

/** `YYYY-MM-DD`, the format of every date query parameter of the analytics API. */
export const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

const DAY_MS = 24 * 60 * 60 * 1000;

/** Milliseconds of a calendar date at UTC midnight, or null when the date does not exist (2026-02-30). */
function dayValue(date: string): number | null {
  const [year, month, day] = date.split('-').map(Number);
  if (year === undefined || month === undefined || day === undefined) return null;
  const value = Date.UTC(year, month - 1, day);
  return new Date(value).toISOString().slice(0, 10) === date ? value : null;
}

/** Checks a `from`–`to` period (both days included): real dates, from ≤ to, at most `maxDays` days. */
export function checkPeriod(from: string, to: string, maxDays: number): void {
  const start = dayValue(from);
  const end = dayValue(to);
  const issues: { field: string; issue: string }[] = [];
  if (start === null) issues.push({ field: 'from', issue: 'from must be a real date' });
  if (end === null) issues.push({ field: 'to', issue: 'to must be a real date' });
  if (start !== null && end !== null) {
    if (end < start) issues.push({ field: 'to', issue: 'to must not be earlier than from' });
    else if ((end - start) / DAY_MS + 1 > maxDays) issues.push({ field: 'to', issue: `period must not exceed ${String(maxDays)} days` });
  }
  if (issues.length > 0) throw ApiError.validation(issues);
}
