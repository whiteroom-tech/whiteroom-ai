// What the day and hour charts on Runs share: the bars each one hands to BarSeries (the same
// counts the engine sent, nothing derived), and centring a bar where the chart scrolls sideways (phones).

import type { BarPoint, ChartToken } from '@whiteroom/ui';
import type { RunDayCount, RunHourCount } from '@/lib/whiteroom/types';
import { hourLabel, runDayLabel } from '@/lib/runs';

/** Bars for the days the list covers, bars for earlier days, the flagged foot, and the rule-activity marker. */
export const IN_RANGE: ChartToken = 'chart-1';
export const EARLIER: ChartToken = 'chart-neutral';
export const FLAGGED: ChartToken = 'warn';
export const RULE_MARK: ChartToken = 'chart-2';

/**
 * One bar per day, oldest first: its runs, the flagged runs at its foot (only when the engine
 * counts them, and never more than the day's runs), and a marker on days with rule activity.
 * `pending` (the counts haven't loaded yet) leaves every day a gap, never a 0 that isn't known.
 */
export function dayBars(days: RunDayCount[], { flaggedKnown, inRange, pending = false, now = Date.now() }: { flaggedKnown: boolean; inRange: (day: string) => boolean; pending?: boolean; now?: number }): BarPoint[] {
  return days.map((d) => ({
    key: d.day,
    label: runDayLabel(d.day, now),
    value: pending ? null : d.runs,
    foot: flaggedKnown && !pending ? Math.min(d.flagged ?? 0, d.runs) : undefined,
    marks: d.ruleActivity && !pending ? [RULE_MARK] : undefined,
    token: inRange(d.day) ? IN_RANGE : EARLIER,
  }));
}

/** 24 bars, midnight first: an hour the engine didn't list has no runs. */
export function hourBars(hours: RunHourCount[]): BarPoint[] {
  const byHour = new Map(hours.map((h) => [h.hour, h]));
  return Array.from({ length: 24 }, (_, h) => {
    const c = byHour.get(h);
    return { key: String(h), label: hourLabel(h), value: c?.runs ?? 0, marks: c?.ruleActivity ? [RULE_MARK] : undefined };
  });
}

/** Which bars get a date under a strip of `n` days: the first, every 7th, and the last. */
export function tickIndexes(n: number, every = 7): number[] {
  if (n <= 0) return [];
  const out: number[] = [];
  for (let i = 0; i < n - 3; i += every) out.push(i);
  out.push(n - 1);
  return out;
}

/** The hours labelled under the hour chart: every third, from midnight. */
export const HOUR_TICKS = [0, 3, 6, 9, 12, 15, 18, 21];

/** Scrolls `el` so bar `i` of `count` sits in the middle of the view. */
export function centreBar(el: HTMLElement, i: number, count: number): void {
  el.scrollLeft = Math.max(0, ((i + 0.5) / count) * el.scrollWidth - el.clientWidth / 2);
}
