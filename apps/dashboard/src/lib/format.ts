// Shared display formatters for the dashboard pages. Pure functions, no React.

import { estimateCost } from './analytics-metrics';
import { dayKey, formatDayKey, formatInZone } from './zone-time';

// Re-exported so display code has one import for cost math + formatting; the
// implementation (and its tests) stay in analytics-metrics.
export { estimateCost };

/** kWh consumed per token — used for the "energy saved" stat. */
export const KWH_PER_TOKEN = 0.0000004;

/** Energy from saved tokens: "≈490 Wh", "≈2.1 kWh"; null when there's nothing to show. */
export function fmtEnergy(tokensSaved: number): string | null {
  return fmtKwh(tokensSaved * KWH_PER_TOKEN);
}

/** "≈490 Wh" / "≈2.1 kWh" from kWh (e.g. the engine's "0.4900 kWh"); null for zero or unreadable. */
export function fmtKwh(kwh: number): string | null {
  if (!(kwh > 0)) return null;
  return kwh < 1 ? `≈${Math.max(1, Math.round(kwh * 1000))} Wh` : `≈${kwh.toFixed(1)} kWh`;
}

/** "+" after a dollar figure that leaves out unpriced usage or dropped calls, so it reads as a lower bound. */
export function partialMark(partial: boolean): string {
  return partial ? '+' : '';
}

/**
 * Token counts, short, never with a trailing ".0": exact below 1,000 ("980");
 * thousands with one decimal below 100K ("4K", "4.1K", "12.3K"), whole above
 * ("120K"); millions with two decimals below 10M ("1.5M", "4.03M"), one above ("12.5M").
 */
export function fmtTokens(n: number): string {
  const trim = (v: number, digits: number) => String(Number(v.toFixed(digits)));
  if (n >= 999_500) { const m = n / 1_000_000; return `${trim(m, m < 10 ? 2 : 1)}M`; }
  if (n >= 1000) { const k = n / 1000; return `${k < 99.95 ? trim(k, 1) : Math.round(k)}K`; }
  return String(Math.round(n));
}

/** A plain count with thousands separators, the same in every locale: "12,345", or "12,345+" for a lower bound. */
export function fmtCount(n: number, atLeast = false): string {
  return `${n.toLocaleString('en-US')}${atLeast ? '+' : ''}`;
}

/** One hour and one day in milliseconds. */
export const HOUR_MS = 3_600_000;
export const DAY_MS = 86_400_000;

/** "1st", "2nd", "3rd", "11th", "100th", "102nd". */
export function ordinal(n: number): string {
  const tens = n % 100;
  const suffix = tens >= 11 && tens <= 13 ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th');
  return `${n}${suffix}`;
}

/** "run" or "runs": the singular only for exactly one, never for a lower bound ("1+ runs"). */
export function plural(n: number, one: string, many = `${one}s`, atLeast = false): string {
  return n === 1 && !atLeast ? one : many;
}

/** "3 checks": the count with its word. */
export function counted(n: number, one: string, many?: string): string {
  return `${n} ${plural(n, one, many)}`;
}

/** Cost in micro-dollars: more precision the smaller the amount ("$0.0042", "$0.123", "$2.37", "$1,234.56"). */
export function fmtCost(micros: number): string {
  if (micros === 0) return '$0.00';
  const d = micros / 1_000_000;
  if (d < 0.01) return `$${d.toFixed(4)}`;
  if (d < 1) return `$${d.toFixed(3)}`;
  return `$${d.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/** Dollars: "$2.37", "$1,234.56"; "<$0.01" for a real but tiny amount; "$0.00" for none. */
export function usd(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return '$0.00';
  if (n < 0.01) return '<$0.01';
  return `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/** A percent (0–100) in whole numbers: "54%", "<1%" for a non-zero value under 1, "0%". '' when unreadable. */
export function fmtPct(pct: number): string {
  if (!Number.isFinite(pct)) return '';
  if (pct > 0 && pct < 1) return '<1%';
  return `${fmtCount(Math.round(pct))}%`;
}

/**
 * A whole-percent change with its direction: "↑ 12%", "↓ 49%", "0%". Callers
 * add the words ("faster", "vs prior 7 days"), so it never relies on colour.
 */
export function fmtChange(pct: number): string {
  const n = Math.round(pct);
  return n === 0 ? '0%' : `${n > 0 ? '↑' : '↓'} ${fmtCount(Math.abs(n))}%`;
}

/** "Oct 1", or "Oct 1, 2025" outside the current year, in the viewer's time zone. '' for an unreadable time. */
export function fmtDay(ts: string | number | Date, now: number = Date.now()): string {
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '';
  const sameYear = dayKey(d.getTime()).slice(0, 4) === dayKey(now).slice(0, 4);
  return formatInZone(d, { month: 'short', day: 'numeric', ...(!sameYear && { year: 'numeric' }) });
}

/** "Sat, Oct 24" for a local YYYY-MM-DD: chart hover titles and day headings. */
export function dayLabel(day: string): string {
  return formatDayKey(day, { weekday: 'short', month: 'short', day: 'numeric' });
}

/** A chart's day axis for a local YYYY-MM-DD: the weekday ("Fri") across 7 days or fewer, else "Dec 4". */
export function fmtAxisDay(day: string, spanDays: number): string {
  return formatDayKey(day, spanDays <= 7 ? { weekday: 'short' } : { month: 'short', day: 'numeric' });
}

/** "2:15 pm" today, else "Oct 1": a time column that's never mistaken for today. '' for an unreadable time. */
export function fmtWhen(ts: string | number | Date, now: number = Date.now()): string {
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '';
  return dayKey(d.getTime()) === dayKey(now) ? fmtTime(d) : fmtDay(d, now);
}

/** "2:15 pm" in the viewer's time zone: the one clock-time wording. '' for an unreadable time. */
export function fmtTime(ts: string | number | Date): string {
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '';
  // ICU puts a narrow no-break space before "PM"; normalise it so copy and tests match.
  return formatInZone(d, { hour: 'numeric', minute: '2-digit' }).replace(/\s/g, ' ').toLowerCase();
}

/** "just now", "5 min ago", "2 hours ago", "3 days ago": the one relative-time wording. '' for an unreadable time. */
export function timeAgo(ts: string | number | Date, now: number = Date.now()): string {
  const t = new Date(ts).getTime();
  if (!Number.isFinite(t)) return '';
  // A time slightly ahead of this clock reads as just now.
  const s = Math.max(0, Math.round((now - t) / 1000));
  if (s < 60) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} ${plural(h, 'hour')} ago`;
  const d = Math.round(h / 24);
  return `${d} ${plural(d, 'day')} ago`;
}
