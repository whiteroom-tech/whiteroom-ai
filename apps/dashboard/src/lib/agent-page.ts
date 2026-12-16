// Pure helpers for the agent page's charts (Dashboard UX spec, C5): the runs
// per day bars, the health check marks, the 30-day health history strip and
// what the closed rows say. No React, so each can be unit-tested.

import type { BarPoint, ChartToken, PartPattern } from '@whiteroom/ui';
import type { HealthHistoryEvent } from '@/lib/whiteroom/client';
import type { AgentInfo, FleetDiagnosis, RunDayCount, RunDaysResult, RunSummary } from '@/lib/whiteroom/types';
import { dayLabel } from '@/lib/format';
import { addDays, fmtStarted, localDay, runDayLabel, standOut } from '@/lib/runs';
import { dayKey, formatDayKey } from '@/lib/zone-time';
import { checkName } from '@/lib/health-history';
import type { RegisterEntry } from '@/lib/agent-register';
import { whereRowText } from '@/lib/where';

/** The runs per day read: still out, the counts, failed, or not offered by this engine. */
export type RunDaysState = { kind: 'loading' } | { kind: 'ok'; days: RunDayCount[]; flaggedKnown: boolean } | { kind: 'failed' } | { kind: 'unsupported' };

/** How many days the runs chart covers, today included. */
export const RUN_DAYS = 7;
/** The most runs one picked day lists; past it the day's Audit link has the rest. */
export const DAY_RUNS_MAX = 50;

/** The viewer's last `n` days, oldest first. */
export function lastDays(n: number = RUN_DAYS, now: number = Date.now()): string[] {
  const today = localDay(now);
  return Array.from({ length: n }, (_, i) => addDays(today, i - (n - 1)));
}

/** The engine's answer as the page keeps it: every one of the 7 days, zero where it listed none. */
export function runDaysState(res: RunDaysResult | { unsupported: true }, now: number = Date.now()): RunDaysState {
  if ('unsupported' in res) return { kind: 'unsupported' };
  if (!Array.isArray(res.days)) return { kind: 'failed' };
  const by = new Map(res.days.map((d) => [d.day, d]));
  // Flagged counts come from a newer engine, and not for a range too busy to count.
  const flaggedKnown = !res.flaggedUnavailable && res.days.every((d) => d.flagged !== undefined);
  return { kind: 'ok', flaggedKnown, days: lastDays(RUN_DAYS, now).map((day) => by.get(day) ?? { day, runs: 0, ...(flaggedKnown ? { flagged: 0 } : {}) }) };
}

/** One bar per day: "Sun" under it, "Today · Sun, Dec 6" in the hover, flagged runs at its foot when the engine counts them. */
export function runBars(days: RunDayCount[], flaggedKnown: boolean, now: number = Date.now()): BarPoint[] {
  return days.map((d) => ({
    key: d.day,
    label: runDayLabel(d.day, now),
    tick: formatDayKey(d.day, { weekday: 'short' }),
    value: d.runs,
    foot: flaggedKnown ? Math.min(d.flagged ?? 0, d.runs) : undefined,
  }));
}

/**
 * Whether the agent has never made a call: no lifetime tokens or tasks and no run
 * number. An agent that has, but is quiet this week, is not new.
 */
export function neverCalled(a: Pick<AgentInfo, 'lifetime' | 'watchNumber' | 'tasksCompleted' | 'currentShift' | 'lastShift'>): boolean {
  if (a.lifetime && (a.lifetime.tokensUsed > 0 || a.lifetime.tasksCompleted > 0)) return false;
  return !a.currentShift && !a.lastShift && !(a.watchNumber && a.watchNumber > 0) && !(a.tasksCompleted && a.tasksCompleted > 0);
}

/** The runs that started on the viewer's `day`, newest first as given. */
export function runsOnDay(runs: RunSummary[], day: string): RunSummary[] {
  return runs.filter((r) => dayKey(Date.parse(r.startedAt)) === day);
}

/**
 * Whether the runs already on the page cover a day: every run the day counted is among them.
 * A day with more than that needs its own read.
 */
export function dayCovered(loaded: RunSummary[], day: string, count: number): boolean {
  return runsOnDay(loaded, day).length >= count;
}

// ── Health check marks ─────────────────────────────────────────────────────

export type CheckResult = 'problem' | 'passed' | 'needs_data' | 'set_aside';
export interface CheckMark { name: string; result: CheckResult; word: string }

const SET_ASIDE: Record<string, string> = { snoozed: 'Snoozed', dismissed: 'Dismissed', reported_implemented: 'Marked fixed', resolved: 'Stopped happening' };

/** How each result is drawn: never by colour alone (a problem is ringed, waiting is an empty dashed box). */
export const CHECK_PAINT: Record<CheckResult, { token: ChartToken; pattern: PartPattern }> = {
  problem: { token: 'warn', pattern: 'solid' },
  passed: { token: 'ok', pattern: 'solid' },
  needs_data: { token: 'chart-neutral', pattern: 'outline' },
  set_aside: { token: 'chart-neutral', pattern: 'solid' },
};

/** One mark per check the fleet health check ran for this agent: problems first, then passed, then the rest. */
export function healthMarks(d: FleetDiagnosis | null, agentId: string): CheckMark[] {
  const report = d?.reports.find((r) => r.agentId === agentId);
  if (!report) return [];
  const out: CheckMark[] = [];
  for (const f of report.findings) if (f.status === 'open') out.push({ name: checkName(f.detector), result: 'problem', word: 'Problem' });
  for (const c of report.clear) out.push({ name: checkName(c.detector), result: 'passed', word: 'Passed' });
  for (const n of report.notMeasured) out.push({ name: checkName(n.detector), result: 'needs_data', word: 'Needs more data' });
  for (const f of report.findings) if (f.status !== 'open') out.push({ name: checkName(f.detector), result: 'set_aside', word: SET_ASIDE[f.status] ?? f.status.replace(/_/g, ' ') });
  return out;
}

// ── Health history strip ───────────────────────────────────────────────────

export type HistoryTone = 'warn' | 'ok' | 'neutral';
export interface HistoryCell { day: string; label: string; events: HealthHistoryEvent[]; tone: HistoryTone | null }

/** A day's mark: amber when a problem was found, green when one cleared, else neutral. */
export function historyTone(events: Pick<HealthHistoryEvent, 'event'>[]): HistoryTone {
  if (events.some((e) => e.event === 'opened')) return 'warn';
  if (events.some((e) => e.event === 'resolved' || e.event === 'marked_fixed')) return 'ok';
  return 'neutral';
}

export const HISTORY_TONE_WORD: Record<HistoryTone, string> = { warn: 'Found a problem', ok: 'Cleared', neutral: 'Other entries' };
export const HISTORY_PAINT: Record<HistoryTone, ChartToken> = { warn: 'warn', ok: 'ok', neutral: 'chart-neutral' };

/**
 * The viewer's last `days` days, oldest first, each with what the health checks recorded on it
 * (newest first, as the engine sends them). An event outside those days isn't on the strip;
 * Table view lists it.
 */
export function historyStrip(events: HealthHistoryEvent[], days = 30, now: number = Date.now()): HistoryCell[] {
  const by = new Map<string, HealthHistoryEvent[]>();
  for (const e of events) {
    const t = Date.parse(e.at);
    if (Number.isNaN(t)) continue;
    const k = dayKey(t);
    by.set(k, [...(by.get(k) ?? []), e]);
  }
  return lastDays(days, now).map((day) => {
    const list = by.get(day) ?? [];
    return { day, label: dayLabel(day), events: list, tone: list.length ? historyTone(list) : null };
  });
}

/** The day whose entries show first: the latest marked one; null when the strip is empty. */
export function latestHistoryDay(cells: HistoryCell[]): string | null {
  for (let i = cells.length - 1; i >= 0; i--) if (cells[i].events.length) return cells[i].day;
  return null;
}

// ── Rows ───────────────────────────────────────────────────────────────────

/** What the Recent runs row says: the newest run, amber when it had any rule activity (a flag, a block, or a Watch rule that would have acted). */
export function runsRowSummary(state: { kind: 'loading' | 'failed' | 'unsupported' } | { kind: 'ok'; runs: RunSummary[] }): { text: string; warn: boolean } {
  if (state.kind !== 'ok') return { text: state.kind === 'loading' ? 'Loading…' : state.kind === 'failed' ? 'Couldn’t load' : 'Not available yet', warn: false };
  const r = state.runs[0];
  if (!r) return { text: 'No runs in the last 7 days', warn: false };
  const stood = standOut(r);
  const warn = stood.tone === 'flag' || stood.tone === 'blocked' || stood.tone === 'rule';
  return { text: `${warn ? '⚠ ' : ''}Last run #${r.shift} · ${fmtStarted(r.startedAt)}${stood.tone === 'clean' ? '' : ` · ${stood.text.replace(' (Watch)', '')}`}`, warn };
}

export interface SetupPart { label: string; value: string; warn?: boolean }

/**
 * What the closed Setup row says: the name, the contact, the task type, and the register only
 * when it needs something ("Lead intake · You, the owner · Task type lead intake"). A part the
 * viewer has no panel for (no names on this engine, not the owner) is left out. `label` names
 * the part; it is written before the value only where the value alone wouldn't say what it is.
 */
export function setupSummary(s: {
  /** undefined: this engine has no names. */
  name?: string | null;
  /** undefined: no Contact panel for this viewer. */
  contact?: string;
  taskType: string | null | undefined;
  /** Cost has no score for want of a task type. */
  costNotScored: boolean;
  /** undefined: no Register panel for this viewer. */
  register?: { entry: RegisterEntry | null; updatedAt: string | null } | 'error';
  /** Where it operates: its places, null for not set, 'error' for a failed read. undefined: no such panel (no pack on, an older engine, not the owner). */
  where?: readonly string[] | null | 'error';
}): SetupPart[] {
  const out: SetupPart[] = [];
  if (s.name !== undefined) out.push({ label: '', value: s.name || 'No name' });
  if (s.contact !== undefined) out.push({ label: '', value: s.contact });
  out.push(s.taskType
    ? { label: 'Task type', value: s.taskType }
    : { label: 'Task type', value: s.costNotScored ? 'not set, so Cost is not scored' : 'not set', warn: true });
  if (s.register === 'error') out.push({ label: 'Register', value: 'couldn’t load' });
  else if (s.register && !s.register.entry) out.push({ label: 'Register', value: 'not filled in', warn: true });
  // "Where: NY, CO", "Where: every US state", "Where: not set" (amber: the panel only shows with compliance checks on).
  if (s.where === 'error') out.push({ label: 'Where:', value: 'couldn’t load' });
  else if (s.where !== undefined) out.push({ label: 'Where:', value: whereRowText(s.where), ...(s.where === null && { warn: true }) });
  return out;
}
