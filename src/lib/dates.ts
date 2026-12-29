/**
 * UTC day helpers shared by server components, client components and date inputs.
 *
 * Every loan date in LendLoop is a `YYYY-MM-DD` UTC day. The same helper feeds the
 * `todayUtc` argument of the six date-aware Convex queries and the `min` of every
 * `<input type="date">` (review item R-09), so the picker can never offer a day the
 * server would refuse.
 */

const MS_PER_DAY = 86_400_000;
export const MAX_LOAN_DAYS = 30;

export function getTodayUtc(nowMs: number = Date.now()): string {
  return new Date(nowMs).toISOString().slice(0, 10);
}

function isoToUtcMs(isoDate: string): number {
  const [year, month, day] = isoDate.split("-").map(Number);
  return Date.UTC(year, month - 1, day);
}

export function isIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  return getTodayUtc(isoToUtcMs(value)) === value;
}

export function addDaysUtc(isoDate: string, deltaDays: number): string {
  return getTodayUtc(isoToUtcMs(isoDate) + deltaDays * MS_PER_DAY);
}

/** Whole days from `startIso` to `endIso` (0 when they are the same day). */
export function daysBetweenUtc(startIso: string, endIso: string): number {
  return Math.round((isoToUtcMs(endIso) - isoToUtcMs(startIso)) / MS_PER_DAY);
}

const longDate = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});

const shortDate = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  timeZone: "UTC",
});

/** `2027-01-06` -> `6 Jan 2027`. Falls back to the raw value if it is not a date. */
export function formatDay(isoDate: string): string {
  return isIsoDate(isoDate) ? longDate.format(isoToUtcMs(isoDate)) : isoDate;
}

/** `2027-01-06`, `2027-01-09` -> `6 Jan – 9 Jan 2027` (the year is repeated only when it differs). */
export function formatDayRange(startIso: string, endIso: string): string {
  if (!isIsoDate(startIso) || !isIsoDate(endIso)) return `${startIso} – ${endIso}`;
  if (startIso === endIso) return formatDay(startIso);
  const sameYear = startIso.slice(0, 4) === endIso.slice(0, 4);
  const start = sameYear
    ? shortDate.format(isoToUtcMs(startIso))
    : longDate.format(isoToUtcMs(startIso));
  return `${start} – ${longDate.format(isoToUtcMs(endIso))}`;
}

/** Inclusive length of a loan: same-day is 1 day. */
export function formatLoanLength(startIso: string, endIso: string): string {
  if (!isIsoDate(startIso) || !isIsoDate(endIso) || endIso < startIso) return "";
  const days = daysBetweenUtc(startIso, endIso) + 1;
  return days === 1 ? "1 day" : `${days} days`;
}
