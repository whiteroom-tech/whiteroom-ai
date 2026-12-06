// Performance and Cost's chart series (Dashboard UX spec C2). Pure: each
// chart draws numbers the page already reads, shaped here so the tests can
// check them against the hourly rows and the figures beside them.
import { dayLabel, fmtTime, HOUR_MS } from './format';
import { dailyFrom, daySeries, hourSplitsDays } from './chart-series';
import { addDays, daysBetween, startOfDay, viewerZone } from './zone-time';

/** The days a range covers, as the page holds them. */
export interface DaySpan { fromDay: string; toDay: string }

type HourRow = { hour: string; calls: number; costMicros: number; errorCount?: number };
type HourlyRead = { period?: { start: string; end: string }; hourly: readonly HourRow[] };
type Series = (number | null)[];

/** The three tile lines: one value per column, null where the read didn't cover it. */
export interface TileValues { spend: Series; calls: Series; failed: Series }

export interface TileLines extends TileValues {
  /** One column per day, or per hour when the range is a single day. */
  points: { key: string; label: string }[];
  /** The same columns one period earlier (whole days), for the dashed line; null without a prior read. */
  prior: TileValues | null;
  /** How the hover names the dashed line: "Prior 7 days", or the day before for a one-day range. */
  priorName: string;
  /** An engine hour can span two of the viewer's days (a :30 or :45 zone): it counts on the day it starts. */
  hourSplitsDays: boolean;
}

const FIELDS: { [K in keyof TileValues]: (p: HourRow) => number } = {
  spend: (p) => p.costMicros || 0,
  calls: (p) => p.calls || 0,
  failed: (p) => p.errorCount || 0,
};

const floorHour = (ms: number) => Math.floor(ms / HOUR_MS) * HOUR_MS;
const ceilHour = (ms: number) => Math.ceil(ms / HOUR_MS) * HOUR_MS;

/** The range's days, oldest first. */
export function spanDays(span: DaySpan): string[] {
  const n = daysBetween(span.fromDay, span.toDay) + 1;
  return Array.from({ length: Math.max(0, n) }, (_, i) => addDays(span.fromDay, i));
}

/**
 * The whole days before a range, the same number of them: `[from − N days, from)`,
 * where `from` is the start of the range's first day. Yesterday, for Today.
 * Not the engine's own prior window, which moves with every read.
 */
export function priorWindow(span: DaySpan, zone: string = viewerZone()): { from: Date; to: Date } {
  const n = daysBetween(span.fromDay, span.toDay) + 1;
  return { from: new Date(startOfDay(addDays(span.fromDay, -n), zone)), to: new Date(startOfDay(span.fromDay, zone)) };
}

/**
 * Whether a prior read's returned period falls within the prior window. The
 * engine rounds a window out to whole UTC hours, so in a :30 or :45 zone the
 * period never starts at local midnight: the window's start is floored to the
 * hour and its end rounded up before comparing. An engine that ignored the
 * window (it answers for now) fails this, and no dashed line is drawn.
 */
export function priorFits(period: { start: string; end: string } | undefined, w: { from: Date; to: Date }): boolean {
  if (!period) return false;
  const start = Date.parse(period.start);
  const end = Date.parse(period.end);
  if (Number.isNaN(start) || Number.isNaN(end) || end < start) return false;
  return start >= floorHour(w.from.getTime()) && end <= ceilHour(w.to.getTime());
}

/** One value per hour from `first`, `n` of them; null for an hour outside what the read covered. */
function hourValues(read: HourlyRead, first: number, n: number, field: (p: HourRow) => number): Series {
  const byHour = new Map<number, number>();
  for (const p of read.hourly) {
    const t = Date.parse(p.hour);
    if (!Number.isNaN(t)) byHour.set(floorHour(t), (byHour.get(floorHour(t)) ?? 0) + field(p));
  }
  const from = read.period ? Date.parse(read.period.start) : NaN;
  const to = read.period ? Date.parse(read.period.end) : NaN;
  return Array.from({ length: n }, (_, i) => {
    const h = first + i * HOUR_MS;
    if (h + HOUR_MS <= from || h >= to) return null;
    return byHour.get(h) ?? 0;
  });
}

function dayValues(read: HourlyRead, days: string[], field: (p: HourRow) => number, zone: string): Series {
  const from = read.period ? Date.parse(read.period.start) : NaN;
  // A day that starts before the read does is a gap, never 0. Without a period (older fixtures), every day counts as read.
  return daySeries(days, dailyFrom(read.hourly, field, zone), Number.isNaN(from) ? -Infinity : from, zone);
}

/**
 * The Spend, Model calls and Failed calls tile lines for a range, from the
 * hourly rows the page already read: a column per day in the viewer's zone,
 * or per hour when the range is one day. `prior` is the read of the whole
 * days before (see `priorWindow`), lined up column for column.
 */
export function tileLines(read: HourlyRead, span: DaySpan, prior: HourlyRead | null = null, zone: string = viewerZone(), now: number = Date.now()): TileLines {
  const days = spanDays(span);
  const start = startOfDay(span.fromDay, zone);
  const end = Math.min(startOfDay(addDays(span.toDay, 1), zone), now);
  const split = hourSplitsDays(zone, start, end);
  const each = (fn: (field: (p: HourRow) => number) => Series): TileValues => ({ spend: fn(FIELDS.spend), calls: fn(FIELDS.calls), failed: fn(FIELDS.failed) });

  if (days.length === 1) {
    const first = floorHour(start);
    const n = Math.max(0, Math.ceil((end - first) / HOUR_MS));
    const w = priorWindow(span, zone);
    const priorFirst = floorHour(w.from.getTime());
    return {
      points: Array.from({ length: n }, (_, i) => ({ key: new Date(first + i * HOUR_MS).toISOString(), label: fmtTime(first + i * HOUR_MS) })),
      ...each((f) => hourValues(read, first, n, f)),
      prior: prior ? each((f) => hourValues(prior, priorFirst, n, f)) : null,
      priorName: dayLabel(addDays(span.fromDay, -1)),
      hourSplitsDays: split,
    };
  }
  const priorDays = days.map((d) => addDays(d, -days.length));
  return {
    points: days.map((d) => ({ key: d, label: dayLabel(d) })),
    ...each((f) => dayValues(read, days, f, zone)),
    prior: prior ? each((f) => dayValues(prior, priorDays, f, zone)) : null,
    priorName: `Prior ${days.length} days`,
    hourSplitsDays: split,
  };
}

/** Whether a line has anything to draw: a tile whose every column is zero or unread keeps just its number. */
export function hasLine(...lists: (Series | null | undefined)[]): boolean {
  return lists.some((l) => !!l && l.some((v) => v != null && v > 0));
}

const cents = (micros: number) => Math.round(micros / 10_000);

/**
 * The Saved tile's line: each day's "Saved by WhiteRoom" in the range, from
 * the same audit read as the tile's total. Null (no line) unless its days add
 * up to that total to the cent: on an older engine the tile's cache figure
 * comes from elsewhere, and a line that doesn't add up to its tile isn't drawn.
 * A one-day range has no line either.
 */
export function savedLine(byDay: Record<string, number> | null | undefined, span: DaySpan, totalMicros: number): { points: { key: string; label: string }[]; values: number[] } | null {
  if (!byDay) return null;
  const days = spanDays(span);
  const values = days.map((d) => byDay[d] ?? 0);
  const all = Object.values(byDay).reduce((n, v) => n + v, 0);
  const shown = values.reduce((n, v) => n + v, 0);
  // One day (Today) has no shape to show: the tile's number already is that day.
  if (days.length < 2) return null;
  if (cents(shown) !== cents(totalMicros) || cents(all) !== cents(totalMicros)) return null;
  return { points: days.map((d) => ({ key: d, label: dayLabel(d) })), values };
}

/**
 * By day's input per day. A day the week's read didn't reach (an older engine answering with a shorter window) is
 * unread, never 0: its input isn't known. A day it covered with no calls is a true 0. No period on the read: all days count as read.
 */
export function readDays<T extends { day: string }>(
  days: T[], input: Map<string, number>, readFromIso?: string | null, zone: string = viewerZone(),
): Array<T & { used: number; unread?: boolean }> {
  const readFrom = readFromIso ? Date.parse(readFromIso) : NaN;
  return days.map((d) => (startOfDay(d.day, zone) < readFrom ? { ...d, used: 0, unread: true } : { ...d, used: input.get(d.day) ?? 0 }));
}

/**
 * A tile line's name for a screen reader: "Spend, last 7 days, with the prior 7 days dashed." and, when the
 * viewer's zone is a part-hour from the engine's, that an hour spanning two days counts on the day it starts.
 */
export function tileLineLabel(name: string, rangeLabel: string, lines: Pick<TileLines, 'prior' | 'priorName' | 'hourSplitsDays'>): string {
  // "the prior 7 days", or the day before by its own name ("Mon, Nov 30").
  const priorName = lines.priorName.startsWith('Prior ') ? `the p${lines.priorName.slice(1)}` : lines.priorName;
  const prior = lines.prior ? `, with ${priorName} dashed` : '';
  return `${name}, ${rangeLabel}${prior}.${lines.hourSplitsDays ? ' An hour that spans two days counts on the day it starts.' : ''}`;
}
