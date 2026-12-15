import 'server-only';
import { fleetReport, performanceAgentsRecent, performanceAgentsTotalsWindow, performanceFleetHourly, WhiteRoomApiError } from '@/lib/whiteroom/client';
import { monthWindow, type CostPartial } from './actuals';

// A linked business case's agent model cost for one month (Agent ROI MVP spec Rev 2.0 §6, §9),
// read from the engine on the server with the token fleet-access.ts gave: the linked agents'
// costMicros over the month's from/to window (at list prices, an estimate), and what that
// figure leaves out. Never a number for a read that didn't answer for exactly that window:
// partial is labelled, and nothing is ever shown as $0 because it couldn't be read.
//
// Per-agent spend over a window comes from performance_agents_totals with from/to (its
// agent_ids list is the linked agents). performance_index takes the window too, but sums the
// whole fleet, so it can't say what these agents cost. An engine that reads
// performance_agents_totals only by hours_back answers for its own window; the returned
// period shows it, and the month is then "unavailable", never that window's figure.
// Completeness: unpriced calls or a missing-spend bound per agent where the engine sends them
// (engine PR 646), else the fleet's hours
// (performance_fleet_hourly, the same window), so the label errs towards "partial". Dropped
// calls are only known per fleet hour.

export type MonthCost =
  | { kind: 'ok'; costMicros: bigint; partial: CostPartial | null }
  /** The engine couldn't give the month's figure for these agents now. */
  | { kind: 'unavailable' }
  /** All of the month is older than the history the fleet keeps. */
  | { kind: 'out_of_history' };

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** The engine's refusal of a window starting before the fleet's history, with how many days it keeps. */
const OLDER_THAN_HISTORY = /older than the history this fleet keeps \((\d+) days\)/;

const num = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;

async function readWindow(fleetId: string, token: string, agentIds: string[], from: Date, to: Date): Promise<{ costMicros: bigint; unpriced: boolean; dropped: boolean } | null> {
  const [totals, hourly] = await Promise.all([
    performanceAgentsTotalsWindow(fleetId, agentIds, { from, to }, token),
    performanceFleetHourly(fleetId, undefined, token, { from, to }),
  ]);
  // Only an answer for exactly this window, for every agent asked, is a figure.
  if (!totals?.period || Date.parse(totals.period.start) !== from.getTime() || Date.parse(totals.period.end) !== to.getTime()) return null;
  if (!Array.isArray(totals.agents) || totals.agents.length !== agentIds.length) return null;
  if (!hourly || hourly.error || !Array.isArray(hourly.hourly)) return null;
  let costMicros = BigInt(0);
  // Per-agent completeness (engine PR 646): unpriced attempts, and a bound on spend not in costMicros.
  let perAgent = true, unpriced = false;
  // Matched by id, not position: every agent asked must be answered exactly once.
  const byId = new Map(totals.agents.map((a) => [a.agentId, a]));
  if (byId.size !== agentIds.length) return null;
  for (const id of agentIds) {
    const a = byId.get(id);
    if (!a || a.error || !a.totals || !num(a.totals.costMicros)) return null;
    costMicros += BigInt(a.totals.costMicros);
    const t = a.totals as { unpricedAttempts?: unknown; missingSpendBoundMicros?: unknown };
    if (num(t.unpricedAttempts) || num(t.missingSpendBoundMicros)) {
      unpriced ||= (num(t.unpricedAttempts) && t.unpricedAttempts > 0) || (num(t.missingSpendBoundMicros) && t.missingSpendBoundMicros > 0);
    } else {
      perAgent = false;
    }
  }
  let fleetUnpriced = false, dropped = false;
  for (const h of hourly.hourly) {
    if ((h.unpricedAttempts ?? 0) > 0 || (h.missingSpendBoundMicros ?? 0) > 0 || (h.unboundedAttempts ?? 0) > 0) fleetUnpriced = true;
    if ((h.droppedAttempts ?? 0) > 0) dropped = true;
  }
  return { costMicros, unpriced: perAgent ? unpriced : fleetUnpriced, dropped };
}

/** The month's agent cost for these agents. `agentIds` are the plan's stored, checked ids. */
export async function readMonthCost(fleetId: string, token: string, agentIds: string[], month: string, now: number = Date.now()): Promise<MonthCost> {
  const { from, to } = monthWindow(month);
  let start = from, retention = false;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const got = await readWindow(fleetId, token, agentIds, start, to);
      if (!got) return { kind: 'unavailable' };
      const partial = got.unpriced || got.dropped || retention ? { unpriced: got.unpriced, dropped: got.dropped, retention } : null;
      return { kind: 'ok', costMicros: got.costMicros, partial };
    } catch (e) {
      // The month starts before the fleet's history: read the part it still holds, labelled partial.
      const days = e instanceof WhiteRoomApiError && e.status === 400 ? OLDER_THAN_HISTORY.exec(e.reason ?? '')?.[1] : undefined;
      if (attempt > 0 || !days) return { kind: 'unavailable' };
      // An hour inside the history, on an hour boundary: the engine takes from/to on the hour only
      // (the month's own bounds are midnights UTC, so on the hour too).
      const earliest = Math.ceil((now - Number(days) * DAY) / HOUR) * HOUR + HOUR;
      if (earliest >= to.getTime()) return { kind: 'out_of_history' };
      start = new Date(Math.max(earliest, from.getTime()));
      retention = true;
    }
  }
  return { kind: 'unavailable' };
}

/**
 * The fleet's agent ids, for checking a link: those fleet_report lists by status (it leaves out an agent
 * mid-handover, `handover_in`), plus every agent with calls in the last 14 days, so a working agent is never
 * left out. Null when the engine couldn't say.
 */
export async function fleetAgentIds(fleetId: string, token: string): Promise<string[] | null> {
  try {
    const [report, recent] = await Promise.all([fleetReport(fleetId, token), performanceAgentsRecent(fleetId, token).catch(() => null)]);
    if (report.error || !report.status) return null;
    const s = report.status;
    const active = Array.isArray(recent?.agents) ? recent.agents.map((a) => a.agentId) : [];
    return [...new Set([...(s.working ?? []), ...(s.resting ?? []), ...(s.idle ?? []), ...(s.handover_out ?? []), ...active])].filter((id) => typeof id === 'string');
  } catch {
    return null;
  }
}
