import { ConvexError } from "convex/values";

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MS_PER_DAY = 86_400_000;

export function toUtcDateString(nowMs: number = Date.now()): string {
  return new Date(nowMs).toISOString().slice(0, 10);
}

export function isValidIsoDate(value: string): boolean {
  if (!ISO_DATE_RE.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return (
    parsed.getUTCFullYear() === year &&
    parsed.getUTCMonth() === month - 1 &&
    parsed.getUTCDate() === day
  );
}

export function isoDateToUtcMs(isoDate: string): number {
  const [year, month, day] = isoDate.split("-").map(Number);
  return Date.UTC(year, month - 1, day);
}

export function daysBetween(startIso: string, endIso: string): number {
  return Math.round((isoDateToUtcMs(endIso) - isoDateToUtcMs(startIso)) / MS_PER_DAY);
}

export function addUtcDays(isoDate: string, deltaDays: number): string {
  return toUtcDateString(isoDateToUtcMs(isoDate) + deltaDays * MS_PER_DAY);
}

/**
 * Queries receive `todayUtc` explicitly from the client/server component so Convex's
 * reactive cache stays deterministic and updates cleanly across 00:00 UTC.
 * The server validates the format and bounds it within ±1 day of the server UTC clock.
 */
export function assertClientToday(todayUtc: string, nowMs: number = Date.now()): string {
  if (!isValidIsoDate(todayUtc)) {
    throw new ConvexError("INVALID_TODAY");
  }
  const serverToday = toUtcDateString(nowMs);
  const diff = Math.abs(daysBetween(serverToday, todayUtc));
  if (diff > 1) {
    throw new ConvexError("INVALID_TODAY");
  }
  return todayUtc;
}
