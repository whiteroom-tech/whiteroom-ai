// Monthly actuals for a business case (Agent ROI MVP spec Rev 2.0 §6): the month keys, the
// strict check of what a person enters for a month, and the report's maths against the forecast
// frozen at link time. Pure, like calc.ts: no DOM, no I/O; the server, the page and the
// Performance row all use it. Integer wire units and exact BigInt, rounded only at the end,
// half away from zero (calc.ts div). Missing numbers stay null, never zero.

import { calculateScenario, div, REDUCTION_LIMIT, type ScenarioResult } from './calc';
import { money, moneyCents } from './format';
import type { Checked, Scenario } from './plan';

const n = (v: number | bigint | string) => BigInt(v);
const ZERO = n(0);

/** Shown on the link form: what is read from the fleet, word for word (§6). */
export const LINK_SENTENCE = 'Agent model cost for these agents, read from WhiteRoom each month. Nothing else leaves your fleet.';
/** Under the report, on screen and in print (§6). */
export const ACTUALS_FOOTER = 'Actuals compare with your own baseline estimate. This is not a controlled test.';
export const ACCESS_LOST = 'No longer have access to this fleet';
/** Most agents one business case tracks: a picker's worth, well under the engine's batched-read cap of 500. */
export const MAX_LINKED_AGENTS = 100;

// ---------------------------------------------------------------------------
// Months.
//
// A month is "yyyy-mm". The fleet's time zone isn't known to the dashboard (the engine keeps
// none per fleet), so months are calendar months in UTC: the same boundaries for everyone who
// reads the fleet, and they never move when someone changes their own display zone.

const MONTH = /^(\d{4})-(0[1-9]|1[0-2])$/;
const FIRST_YEAR = 2020;
const pad = (v: number) => String(v).padStart(2, '0');
const SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function parseMonth(key: unknown): { year: number; month: number } | null {
  if (typeof key !== 'string') return null;
  const m = MONTH.exec(key);
  if (!m) return null;
  const year = Number(m[1]);
  return year >= FIRST_YEAR && year <= 2100 ? { year, month: Number(m[2]) } : null;
}

const keyOf = (year: number, month: number) => `${year}-${pad(month)}`;

/** The newest month that can be recorded: from the 1st, the previous calendar month. */
export function lastCompletedMonth(now: number = Date.now()): string {
  const d = new Date(now);
  const y = d.getUTCFullYear(), m = d.getUTCMonth() + 1;
  return m === 1 ? keyOf(y - 1, 12) : keyOf(y, m - 1);
}

/** A well-formed month that has ended. Whether the fleet's history still holds it is the cost read's to say. */
export function isCompletedMonth(key: unknown, now: number = Date.now()): key is string {
  return parseMonth(key) !== null && (key as string) <= lastCompletedMonth(now);
}

/** The month's instants: its first moment and the next month's. */
export function monthWindow(key: string): { from: Date; to: Date } {
  const p = parseMonth(key);
  if (!p) throw new Error('invalid month');
  return { from: new Date(Date.UTC(p.year, p.month - 1, 1)), to: new Date(Date.UTC(p.year, p.month, 1)) };
}

/** "Nov", or "Nov 2026". */
export function monthLabel(key: string, withYear = false): string {
  const p = parseMonth(key);
  if (!p) return key;
  return withYear ? `${SHORT[p.month - 1]} ${p.year}` : SHORT[p.month - 1];
}

/** The last `count` completed months, newest first: what the record form offers. */
export function recordableMonths(now: number = Date.now(), count = 12): string[] {
  const out: string[] = [];
  let { year, month } = parseMonth(lastCompletedMonth(now))!;
  for (let i = 0; i < count && year >= FIRST_YEAR; i++) {
    out.push(keyOf(year, month));
    month -= 1;
    if (month === 0) { month = 12; year -= 1; }
  }
  return out;
}

/** "2026-11" -> "2026-11-01", the stored date. */
export const monthDate = (key: string) => `${key}-01`;

// ---------------------------------------------------------------------------
// What a person enters for a month (PUT /api/roi/plans/[id]/months/[yyyy-mm]).

export interface MonthEntry {
  cases: number;
  /** Optional: null = not entered, never zero. */
  accepted: number | null;
  /** Human time on those cases, review and rework included, in seconds. */
  humanSeconds: number;
  otherCostCents: number;
  /** Signed cents; null = unknown (blank). */
  spendReductionCents: number | null;
}

export const MONTH_FIELDS = ['cases', 'accepted', 'humanSeconds', 'otherCostCents', 'spendReductionCents'] as const;
export const CASES_MAX = 10_000_000;
/** 10 million cases at 24 hours each: no real month is near it. */
export const HUMAN_SECONDS_MAX = CASES_MAX * 24 * 3600;
export const OTHER_COST_MAX = 10_000_000_000;
export const MONTH_BODY_MAX_BYTES = 1024;

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const isInt = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v);

/** Strict: unknown fields, wrong types and out-of-range values are refused with the field's name, never its value. */
export function checkMonthEntry(raw: unknown): Checked<MonthEntry> {
  if (!isRecord(raw)) return { ok: false, field: '' };
  const extra = Object.keys(raw).find((k) => !(MONTH_FIELDS as readonly string[]).includes(k));
  if (extra !== undefined) return { ok: false, field: extra };
  for (const k of MONTH_FIELDS) if (!(k in raw)) return { ok: false, field: k };
  const { cases, accepted, humanSeconds, otherCostCents, spendReductionCents } = raw;
  if (!isInt(cases) || cases < 0 || cases > CASES_MAX) return { ok: false, field: 'cases' };
  if (accepted !== null && (!isInt(accepted) || accepted < 0 || accepted > cases)) return { ok: false, field: 'accepted' };
  if (!isInt(humanSeconds) || humanSeconds < 0 || humanSeconds > HUMAN_SECONDS_MAX) return { ok: false, field: 'humanSeconds' };
  if (!isInt(otherCostCents) || otherCostCents < 0 || otherCostCents > OTHER_COST_MAX) return { ok: false, field: 'otherCostCents' };
  if (spendReductionCents !== null && (!isInt(spendReductionCents) || Math.abs(spendReductionCents) > REDUCTION_LIMIT)) return { ok: false, field: 'spendReductionCents' };
  return { ok: true, value: { cases, accepted: accepted as number | null, humanSeconds, otherCostCents, spendReductionCents: spendReductionCents as number | null } };
}

// ---------------------------------------------------------------------------
// Agent cost completeness, from the engine's read.

/** What a month's agent cost leaves out. Null on a month means complete. */
export interface CostPartial {
  /** Calls with no catalogue price, or no usage reported: their spend isn't in the figure. */
  unpriced: boolean;
  /** Calls the capture queue dropped: not recorded at all. */
  dropped: boolean;
  /** Part of the month is older than the history the fleet keeps. */
  retention: boolean;
}

export function checkCostPartial(v: unknown): CostPartial | null {
  if (!isRecord(v)) return null;
  const p = { unpriced: v.unpriced === true, dropped: v.dropped === true, retention: v.retention === true };
  return p.unpriced || p.dropped || p.retention ? p : null;
}

/** "Partial: some calls had no price, some days are past the fleet's history". */
export function partialText(p: CostPartial): string {
  const why = [
    p.unpriced && 'some calls had no price',
    p.dropped && 'some calls were dropped before they were recorded',
    p.retention && 'part of the month is older than the fleet’s history',
  ].filter(Boolean);
  return `Partial: ${why.join(', ')}`;
}

// ---------------------------------------------------------------------------
// A recorded month and the report.

export interface MonthRecord extends MonthEntry {
  month: string;
  agentCostMicros: bigint;
  costPartial: CostPartial | null;
}

/** One side (forecast or actual) of a report row. Null = unknown, shown as such. */
export interface Measures {
  cases: bigint;
  /** Hundredths of a minute. Null without cases. */
  minutesPerCase: bigint | null;
  /** Tenths of an hour; negative when staff time went up. */
  hoursReleased: bigint;
  costPerAcceptedCents: bigint | null;
  acceptanceBps: bigint | null;
  netCashCents: bigint | null;
}

/** All of a month's costs over one denominator, so nothing rounds before the end: cents x D. */
const D = n(432_000_000); // 3600 s/h x 10,000 micros/cent x 12 months
const PER_SECOND_RATE = n(120_000); // D / 3600
const PER_MICRO = n(43_200); // D / 10,000
const PER_SETUP = n(36_000_000); // D / 12

interface Sums {
  cases: bigint; accepted: bigint | null; seconds: bigint;
  /** Labor at the plan's rate. */
  laborD: bigint;
  /** Agent + other running costs + setup / 12: the cash costs. */
  cashCostD: bigint;
  reductionD: bigint | null; beforeMinutes: bigint;
}

function sumsOf(rows: MonthRecord[], f: Scenario): Sums {
  const e = f.estimate;
  let s: Sums = { cases: ZERO, accepted: ZERO, seconds: ZERO, laborD: ZERO, cashCostD: ZERO, reductionD: ZERO, beforeMinutes: ZERO };
  for (const r of rows) {
    s = {
      cases: s.cases + n(r.cases),
      accepted: s.accepted === null || r.accepted === null ? null : s.accepted + n(r.accepted),
      seconds: s.seconds + n(r.humanSeconds),
      laborD: s.laborD + n(e.rateCents) * n(r.humanSeconds) * PER_SECOND_RATE,
      cashCostD: s.cashCostD + r.agentCostMicros * PER_MICRO + n(r.otherCostCents) * D + n(e.setupCents) * PER_SETUP,
      reductionD: s.reductionD === null || r.spendReductionCents === null ? null : s.reductionD + n(r.spendReductionCents) * D,
      // Hundredths of a minute x cases: the "before" time these cases would have taken.
      beforeMinutes: s.beforeMinutes + n(e.beforeMin100) * n(r.cases),
    };
  }
  return s;
}

/** The actual side over one or more recorded months. */
export function actualMeasures(rows: MonthRecord[], forecast: Scenario): Measures {
  const s = sumsOf(rows, forecast);
  return {
    cases: s.cases,
    minutesPerCase: s.cases > ZERO ? div(s.seconds * n(100), n(60) * s.cases) : null,
    // (before-minutes x cases - hours x 60) / 60, in tenths of an hour.
    hoursReleased: div(s.beforeMinutes * n(60) - s.seconds * n(100), n(36_000)),
    // (actual hours x rate + agent cost + other costs + setup / 12) / accepted.
    costPerAcceptedCents: s.accepted !== null && s.accepted > ZERO ? div(s.laborD + s.cashCostD, D * s.accepted) : null,
    acceptanceBps: s.accepted !== null && s.cases > ZERO ? div(s.accepted * n(10_000), s.cases) : null,
    // Spending reduction − (agent + other costs + setup / 12); unknown if any month's reduction is blank.
    netCashCents: s.reductionD === null ? null : div(s.reductionD - s.cashCostD, D),
  };
}

/** The forecast side for `months` months of the frozen Expected scenario. */
export function forecastMeasures(f: Scenario, months: number, r: ScenarioResult = calculateScenario(f)): Measures {
  const e = f.estimate, k = n(months);
  const B = f.monthlyLaborReductionCents;
  return {
    cases: n(e.monthlyCases) * k,
    minutesPerCase: n(e.afterMin100),
    hoursReleased: div(n(e.monthlyCases) * n(e.beforeMin100 - e.afterMin100) * k, n(600)),
    costPerAcceptedCents: r.costPerAcceptedProgramCents,
    acceptanceBps: f.acceptanceAfterBps === null ? null : n(f.acceptanceAfterBps),
    // B − running cost − setup/12, a month.
    netCashCents: B === null ? null : div((n(12) * (n(B) - n(e.monthlyCents)) - n(e.setupCents)) * k, n(12)),
  };
}

export interface ReportRow { month: string; forecast: Measures; actual: Measures; partial: CostPartial | null; acceptedEntered: boolean }

export type Lead =
  | { kind: 'quality'; text: string }
  | { kind: 'partial'; text: string }
  | { kind: 'cash_unknown'; text: string }
  | { kind: 'ahead' | 'behind' | 'on_plan' | 'no_forecast'; text: string };

export interface Report {
  rows: ReportRow[];
  /** The calendar year of the newest recorded month, never annualized. Null with nothing recorded. */
  ytd: {
    label: string; months: number; forecast: Measures; actual: Measures;
    /** Its months whose agent cost is partial, oldest first. */
    partialMonths: string[];
    /** Every one of its months has accepted cases entered. */
    acceptedEntered: boolean;
  } | null;
  lead: Lead | null;
}

/** One year's months: "Nov 2026", "Sep–Nov 2026 · 3 months", or with a gap "Sep–Nov 2026 · 2 of 3 months". */
export function coveredLabel(keys: string[]): string {
  const sorted = [...new Set(keys)].sort();
  const first = sorted[0], last = sorted[sorted.length - 1];
  const year = parseMonth(last)!.year;
  if (sorted.length === 1) return monthLabel(last, true);
  const span = parseMonth(last)!.month - parseMonth(first)!.month + 1;
  const count = sorted.length === span ? `${span} months` : `${sorted.length} of ${span} months`;
  return `${monthLabel(first)}–${monthLabel(last)} ${year} · ${count}`;
}

/**
 * The Actuals report (§6): each recorded month and year to date against the forecast, and the
 * lead line, first that applies: quality fell, cost partial, cash unknown, ahead or behind.
 */
export function actualsReport(forecast: Scenario, months: MonthRecord[]): Report {
  const r = calculateScenario(forecast);
  const sorted = [...months].sort((a, b) => (a.month < b.month ? 1 : -1));
  const rows: ReportRow[] = sorted.map((m) => ({
    month: m.month,
    forecast: forecastMeasures(forecast, 1, r),
    actual: actualMeasures([m], forecast),
    partial: m.costPartial,
    acceptedEntered: m.accepted !== null,
  }));
  if (sorted.length === 0) return { rows, ytd: null, lead: null };

  const latest = sorted[0];
  const year = latest.month.slice(0, 4);
  const thisYear = sorted.filter((m) => m.month.startsWith(year));
  const ytd = {
    label: coveredLabel(thisYear.map((m) => m.month)),
    months: thisYear.length,
    forecast: forecastMeasures(forecast, thisYear.length, r),
    actual: actualMeasures(thisYear, forecast),
    partialMonths: thisYear.filter((m) => m.costPartial).map((m) => m.month).sort(),
    acceptedEntered: thisYear.every((m) => m.accepted !== null),
  };
  return { rows, ytd, lead: leadLine(forecast, rows[0], ytd) };
}

/** Acceptance below the plan's "with AI" or below "before". Unknown without accepted cases entered. */
export function qualityFell(f: Scenario, acceptanceBps: bigint | null): boolean {
  if (acceptanceBps === null) return false;
  return (f.acceptanceAfterBps !== null && acceptanceBps < n(f.acceptanceAfterBps))
    || (f.acceptanceBeforeBps !== null && acceptanceBps < n(f.acceptanceBeforeBps));
}

function leadLine(f: Scenario, latest: ReportRow, ytd: NonNullable<Report['ytd']>): Lead {
  if (qualityFell(f, latest.actual.acceptanceBps)) return { kind: 'quality', text: 'Quality fell. Review before expanding.' };
  // Any partial month in the year-to-date figure, named: "Oct and Nov", "Sep, Oct and Nov".
  if (ytd.partialMonths.length) {
    const names = ytd.partialMonths.map((m) => monthLabel(m));
    const list = names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
    return { kind: 'partial', text: `Agent cost is partial for ${list}.` };
  }
  const actual = ytd.actual.netCashCents, plan = ytd.forecast.netCashCents;
  if (actual === null) return { kind: 'cash_unknown', text: 'Operational result only. Enter the spending change to see cash ROI.' };
  if (plan === null) return { kind: 'no_forecast', text: `Net cash ${money(actual, true)}, ${ytd.label}. The plan has no cash estimate to compare with.` };
  const diff = actual - plan;
  if (diff === ZERO) return { kind: 'on_plan', text: `On plan, ${ytd.label}.` };
  return diff > ZERO
    ? { kind: 'ahead', text: `Ahead of plan by ${money(diff)}, ${ytd.label}.` }
    : { kind: 'behind', text: `Behind plan by ${money(-diff)}, ${ytd.label}.` };
}

/**
 * Performance → Cost's line for a linked business case (§6): the month that can be recorded
 * now, as recorded, or "not recorded yet". Quality and partial cost lead when they apply.
 */
export function linkedLine(f: Scenario, month: string, row: MonthRecord | null): { line: string; tag: 'review_quality' | null } {
  const mon = monthLabel(month);
  if (!row) return { line: `${mon} not recorded yet`, tag: null };
  const a = actualMeasures([row], f);
  if (qualityFell(f, a.acceptanceBps)) return { line: `${mon}: quality fell. Review before expanding.`, tag: 'review_quality' };
  if (row.costPartial) return { line: `${mon}: agent cost is partial`, tag: null };
  if (a.costPerAcceptedCents === null) return { line: `${mon}: cost per accepted case unknown`, tag: null };
  const plan = calculateScenario(f).costPerAcceptedProgramCents;
  return { line: `${mon}: ${moneyCents(a.costPerAcceptedCents)} per accepted case (plan ${plan === null ? 'not set' : moneyCents(plan)})`, tag: null };
}

// ---------------------------------------------------------------------------
// On the wire: bigints as decimal strings.

export interface MonthWire extends MonthEntry {
  month: string;
  agentCostMicros: string;
  costPartial: CostPartial | null;
}

export const monthToWire = (m: MonthRecord): MonthWire => ({ ...m, agentCostMicros: m.agentCostMicros.toString() });
export const monthFromWire = (m: MonthWire): MonthRecord => ({ ...m, agentCostMicros: n(m.agentCostMicros) });

/** What the business case page's server component reads for the Actuals section, for the client. */
export interface ActualsView {
  link: { fleetId: string; fleetLabel: string; agentIds: string[]; linkedAt: string; forecast: Scenario } | null;
  /** The person's access to the linked fleet now; 'unknown' when the check couldn't run. Null without a link. */
  access: 'ok' | 'lost' | 'unknown' | null;
  months: MonthWire[];
  /** Fleets this person may link now (their own, then the ones they manage). Null when they couldn't be read. */
  fleets: { id: string; label: string }[] | null;
  /** Months that can be recorded, newest first. */
  recordable: string[];
}
