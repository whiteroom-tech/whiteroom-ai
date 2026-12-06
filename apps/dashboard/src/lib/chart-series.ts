// Day series for charts (Dashboard UX spec B3, "Shared data helpers").
// Hours come from the engine in UTC; days are always the viewer's.
import { addDays, dayKey, offsetMinutes, startOfDay } from './zone-time';

/**
 * Totals hourly points into the viewer's days ("2026-12-04" → total).
 * Each hour counts on the day it starts in `zone`, as `inputByLocalDay`
 * does. In a half-hour zone (India, +5:30) one hour spans two days; it is
 * counted on the first, which the chart's hover note says (`hourSplitsDays`).
 * Unreadable hours and non-finite values are skipped.
 */
export function dailyFrom<T extends { hour: string }>(hourly: readonly T[], field: (p: T) => number, zone: string): Map<string, number> {
  const out = new Map<string, number>();
  for (const p of hourly) {
    const t = Date.parse(p.hour);
    const v = field(p);
    if (Number.isNaN(t) || !Number.isFinite(v)) continue;
    const day = dayKey(t, zone);
    out.set(day, (out.get(day) ?? 0) + v);
  }
  return out;
}

/** The last `n` days in `zone`, oldest first, ending with today. `n` is floored; 0, negative or NaN gives none. */
export function lastNDays(n: number, zone: string, now: number = Date.now()): string[] {
  const count = Number.isFinite(n) ? Math.floor(n) : 0;
  if (count <= 0) return [];
  const today = dayKey(now, zone);
  return Array.from({ length: count }, (_, i) => addDays(today, i - count + 1));
}

/**
 * The value per day a chart draws: the day's total, 0 for a day the read
 * covered but that had no rows, and null (a gap, never 0) for a day that
 * starts before `readFrom`, the first instant the read covered.
 */
export function daySeries(days: readonly string[], totals: ReadonlyMap<string, number>, readFrom: number, zone: string): (number | null)[] {
  return days.map((d) => (startOfDay(d, zone) < readFrom ? null : totals.get(d) ?? 0));
}

/**
 * True when `zone` isn't a whole number of hours from UTC at either end of
 * the charted range, so an engine hour can span two local days. Both ends are
 * checked because a few zones change between a whole and a half hour with the
 * season (Lord Howe: +10:30 and +11).
 */
export function hourSplitsDays(zone: string, fromMs: number = Date.now(), toMs: number = fromMs): boolean {
  return offsetMinutes(fromMs, zone) % 60 !== 0 || offsetMinutes(toMs, zone) % 60 !== 0;
}
