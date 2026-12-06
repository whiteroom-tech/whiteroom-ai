// Overview's charts (Dashboard UX spec C1): the last 7 days as one series for
// the This week card and the Model calls and Spend tile lines, and the parts
// of an agent's rule-activity bar. Nothing here is a new figure: each value is
// one the page already reads.
//
// - The 6 earlier days: the week's hourly read (loadWeekReads), totalled into
//   the viewer's days by dailyFrom.
// - Today: the tiles' own 30-second read, so today's bar and the lines' end
//   dots are the tiles' values and move with them.
// - Flagged runs: a 7-day run_days read for the earlier days, and the fact
//   line's own count for today.

import { dailyFrom, lastNDays } from '@/lib/chart-series';
import { dayLabel } from '@/lib/format';
import { tallyTotal, type GovernanceTally } from '@/lib/governance';
import { formatDayKey, viewerZone } from '@/lib/zone-time';
import type { FleetHourlyDataPoint, RunDaysResult } from '@/lib/whiteroom/types';

/** One of the viewer's days in the week's hourly read. */
export interface WeekDayTotals { calls: number; costUsd: number; partial: boolean }

/**
 * Calls and spend per local day from hourly points at or after `since` and
 * before `until`: the same points, fields and lower-bound rule as
 * `hourTotals`, split by day. A day with no rows is absent (the chart shows
 * it as 0: the read covered it).
 *
 * `until` is where today's own figures start (`localTodayStart`). In a
 * half-hour zone that is the top of the UTC hour holding local midnight, up
 * to 30 minutes early, and the tiles count that whole hour as today. Leaving
 * it out here keeps it off yesterday's bar, so each hour is counted once.
 */
export function weekDayTotals(hourly: readonly FleetHourlyDataPoint[], since = 0, until = Infinity, zone: string = viewerZone()): Record<string, WeekDayTotals> {
  const rows = hourly.filter((h) => { const t = Date.parse(h.hour); return t >= since && t < until; });
  const calls = dailyFrom(rows, (h) => h.calls || 0, zone);
  const micros = dailyFrom(rows, (h) => h.costMicros || 0, zone);
  const gaps = dailyFrom(rows, (h) => ((h.unpricedAttempts ?? 0) > 0 || (h.droppedAttempts ?? 0) > 0 ? 1 : 0), zone);
  const out: Record<string, WeekDayTotals> = {};
  for (const [day, n] of calls) out[day] = { calls: n, costUsd: (micros.get(day) ?? 0) / 1e6, partial: (gaps.get(day) ?? 0) > 0 };
  return out;
}

/**
 * Flagged runs per day from a run_days read, or null when the dots can't be
 * shown: the read failed, the engine has no run_days, it couldn't count
 * flagged runs in the range, or a day comes without a flagged count (an older
 * engine). A day with no runs is left out by the engine: none flagged.
 */
export function flaggedByDay(res: RunDaysResult | { unsupported: true } | null): Record<string, number> | null {
  if (!res || 'unsupported' in res || res.flaggedUnavailable || !Array.isArray(res.days)) return null;
  const out: Record<string, number> = {};
  for (const d of res.days) {
    if (typeof d.flagged !== 'number') return null;
    out[d.day] = d.flagged;
  }
  return out;
}

export interface WeekChartDay {
  /** "2026-12-04" */
  day: string;
  /** "Fri": the axis label. */
  label: string;
  /** "Fri, Dec 4": hover and header title. */
  title: string;
  isToday: boolean;
  /** null: not known (drawn as a gap, never 0). */
  calls: number | null;
  costUsd: number | null;
  /** The day's spend is a lower bound (shown with "+", as on the tile). */
  partial: boolean;
  /** Flagged runs; null hides the day's dot. */
  flagged: number | null;
}

/**
 * The 7 days the charts draw, oldest first, ending today. `days` is the
 * week's hourly read by day (undefined when it never loaded: the earlier days
 * are gaps); `today` and `flaggedToday` are the values the tiles and the fact
 * line show; `flaggedDays` is the 7-day run_days read.
 */
export function weekChartDays(o: {
  days?: Record<string, WeekDayTotals> | null;
  /** The day the week read took as today: `days` holds only the days before it. A later day is a gap until the next read. */
  daysBefore?: string;
  today: { calls: number; costUsd: number; partial?: boolean } | null;
  flaggedDays?: Record<string, number> | null;
  /** The day the flagged read took as today: its counts stand for the days before it. A later day is unknown (no dot, no 0) until the next read. */
  flaggedBefore?: string;
  flaggedToday?: number | null;
  now?: number;
  zone?: string;
}): WeekChartDay[] {
  const zone = o.zone ?? viewerZone();
  const keys = lastNDays(7, zone, o.now ?? Date.now());
  const todayKey = keys[keys.length - 1];
  return keys.map((day): WeekChartDay => {
    const base = { day, label: formatDayKey(day, { weekday: 'short' }), title: dayLabel(day) };
    if (day === todayKey) {
      return { ...base, isToday: true, calls: o.today?.calls ?? null, costUsd: o.today?.costUsd ?? null, partial: !!o.today?.partial, flagged: o.flaggedToday ?? null };
    }
    const covered = !!o.days && (!o.daysBefore || day < o.daysBefore);
    const t = covered ? o.days![day] ?? { calls: 0, costUsd: 0, partial: false } : null;
    return { ...base, isToday: false, calls: t?.calls ?? null, costUsd: t?.costUsd ?? null, partial: !!t?.partial, flagged: o.flaggedDays && (!o.flaggedBefore || day < o.flaggedBefore) ? o.flaggedDays[day] ?? 0 : null };
  });
}

/** The sum of the days that are known, or null when any day is a gap (a total with a hole isn't a week's total). */
export function weekSum(days: readonly WeekChartDay[], field: 'calls' | 'costUsd'): number | null {
  let sum = 0;
  for (const d of days) {
    const v = d[field];
    if (v == null) return null;
    sum += v;
  }
  return sum;
}

export interface RuleBarParts {
  /** Rules acted: blocked, paused, stopped, alerted, trimmed. */
  acted: number;
  /** A Watch rule would have acted. */
  wouldAct: number;
  /** Calls sent to a cheaper model: outside the "caught" total. */
  routed: number;
}

/** An agent's rule-activity bar: acted + would have acted is `tallyTotal`; cheaper model sits outside it. */
export function ruleBarParts(t: GovernanceTally): RuleBarParts {
  return { acted: tallyTotal(t) - t.wouldBlocks, wouldAct: t.wouldBlocks, routed: t.routed ?? 0 };
}

/** The whole bar: every count `ruleOutcomes` words has a place in it. */
export function ruleBarTotal(t: GovernanceTally): number {
  const p = ruleBarParts(t);
  return p.acted + p.wouldAct + p.routed;
}

/** The legend and hover words for the three parts. */
export const RULE_BAR_WORDS = { acted: 'Rule acted', wouldAct: 'Would have acted', routed: 'Went to a cheaper model' } as const;
