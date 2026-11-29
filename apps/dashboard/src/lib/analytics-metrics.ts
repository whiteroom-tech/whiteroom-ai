// Pure analytics math shared by the fleet dashboard and its tests, so the
// tests guard the real implementation instead of a hand-mirrored copy that
// can silently drift out of sync with the dashboard.

import type { RouteAgreement, RouteNet, CacheSummary, SavingsTotals } from './whiteroom/types';
import { addDays, dayKey } from './zone-time';

/** The viewer's last `days` calendar days ending today, oldest first (calendar days, so DST can't skip one). */
function lastDays(days: number, nowMs: number): string[] {
  const today = dayKey(nowMs);
  return Array.from({ length: Math.max(0, days) }, (_, i) => addDays(today, i - days + 1));
}

/**
 * Dollars for saved tokens when the engine doesn't price them (older
 * engines): Haiku 4.5's uncached input rate, $1 per MTok. Saved tokens are
 * input the model never read, so never the output rate. Mirrors the engine's
 * FALLBACK_SAVINGS_RATE_PER_TOKEN; current engines price each agent at its
 * own cache-aware input rate (savingsDollars).
 */
export function estimateCost(tokensSaved: number): number {
  return tokensSaved / 1_000_000;
}

/** Handover and offload savings for a range; partial when some saved tokens had no price. */
export interface GovSavings { tokensSaved: number; costSaved: number; partial: boolean }

/**
 * Tokens and dollars saved for a range: the engine's figures when it sends
 * them, else the same per-agent-day tokens at the fallback rate. `partial`:
 * some saved tokens had no price, so the dollars are a lower bound.
 */
export function savingsDollars(buckets: SavingsBucket[], engine?: SavingsTotals): GovSavings {
  if (engine) return { tokensSaved: engine.tokens, costSaved: engine.usdMicros / 1_000_000, partial: engine.unpricedTokens > 0 };
  const tokensSaved = savedFromBuckets(buckets);
  return { tokensSaved, costSaved: estimateCost(tokensSaved), partial: false };
}

/** Each day's "Saved by WhiteRoom" in micros: smaller context plus, from newer engines, the caching WhiteRoom added (as billing adds them). */
export function savedByDay(context: Array<{ day: string; usdMicros: number }>, cache?: Array<{ day: string; usdMicros: number }>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const d of [...context, ...(cache ?? [])]) out[d.day] = (out[d.day] ?? 0) + d.usdMicros;
  return out;
}

/** A range's caching WhiteRoom added, summed from the engine's per-day figures; null when the engine doesn't split them. */
export function cacheSavedTotal(days: Array<{ usdMicros: number; unpricedReadTokens: number }> | undefined): { micros: number; unpricedReadTokens: number } | null {
  if (!days) return null;
  return { micros: days.reduce((n, d) => n + d.usdMicros, 0), unpricedReadTokens: days.reduce((n, d) => n + d.unpricedReadTokens, 0) };
}

/** A count of calls and what the same usage costs on the model asked for (baseline) and on the cheaper one (cost). */
export interface RouteTotals {
  calls: number; unpricedCalls: number; baselineMicros: number; costMicros: number;
  /** Calls sent to the cheaper model that it didn't answer, and ones it refused: beside `calls`, not in it. Only when the engine counts them. */
  failedCalls?: number; refusedCalls?: number;
}
/**
 * Model routing in a range: the calls that could use a cheaper model (Watch), under `routed` the ones that went
 * to one (Enforce), and under `net` what that saved, measured against runs left on the model asked for.
 */
export interface RouteWatch extends RouteTotals { routed?: RouteTotals; net?: RouteNet; /** How two models' actions compared on sampled calls, by pair; only when a rule compares them. */ agreement?: RouteAgreement[] }

/** The range's figures summed from the engine's per-day rows, Watch and routed apart, with the measured comparison when there is one; null when the engine sends neither. */
export function routeWatchTotal(days: Array<{ applied: boolean; calls: number; unpricedCalls: number; baselineMicros: number; costMicros: number; failedCalls?: number; refusedCalls?: number }> | undefined, net?: RouteNet, agreement?: RouteAgreement[]): RouteWatch | null {
  const zero = (): RouteTotals => ({ calls: 0, unpricedCalls: 0, baselineMicros: 0, costMicros: 0 });
  // The two are read apart: the measured comparison still shows when the per-day rows couldn't be read.
  const compared = agreement && agreement.length > 0 ? { agreement } : {};
  if (!days) return net || agreement?.length ? { ...zero(), ...(net && { net }), ...compared } : null;
  const watch = zero(), routed = zero();
  for (const d of days) {
    const to = d.applied ? routed : watch;
    to.calls += d.calls; to.unpricedCalls += d.unpricedCalls; to.baselineMicros += d.baselineMicros; to.costMicros += d.costMicros;
    // Only a call that was sent elsewhere can fail there or be refused: never a Watch day's.
    if (d.applied && d.failedCalls) to.failedCalls = (to.failedCalls ?? 0) + d.failedCalls;
    if (d.applied && d.refusedCalls) to.refusedCalls = (to.refusedCalls ?? 0) + d.refusedCalls;
  }
  return { ...watch, routed, ...(net && { net }), ...compared };
}

/** What Model routing saved in a range, for the total beside Saved by WhiteRoom. */
export interface RouteSaved {
  /** Signed: negative when the routed runs cost more. */
  micros: number;
  /** Measured against runs left on the model asked for. False: an estimate, the same calls at the two models' list prices. */
  measured: boolean;
  /** An estimate with some routed calls left out for having no price: a lower bound. Never set on a measured figure, where an unpriced run is left out of both sides. */
  partial: boolean;
  /** A measured figure that covers only part of the fleet so far: the rest still needs more runs. */
  partOfFleet: boolean;
}

/**
 * The routing figure to show: the measured one once there are enough runs of
 * each kind, and until then the price difference of the calls that went to a
 * cheaper model, as an estimate. Null when no call was routed and nothing was
 * measured: there is nothing to add.
 */
export function routeSaved(route: RouteWatch | null | undefined): RouteSaved | null {
  const measured = route?.net?.savedMicros;
  if (typeof measured === 'number') return { micros: measured, measured: true, partial: false, partOfFleet: (route?.net?.groups?.waiting ?? 0) > 0 };
  const routed = route?.routed;
  if (!routed || routed.calls <= routed.unpricedCalls) return null;
  return { micros: routed.baselineMicros - routed.costMicros, measured: false, partial: routed.unpricedCalls > 0, partOfFleet: false };
}

/** Prompt-cache figures for the Performance page. */
export interface CacheFigures {
  /** Read savings less the write premium, never below zero (micro-dollars): caching WhiteRoom added only. */
  savedMicros: number;
  /** The agents' own caching, net: shown apart, never added to savings. Null from older engines. */
  agentSavedMicros: number | null;
  readSavedMicros: number;
  writePremiumMicros: number;
  /** Cache reads over all input (fresh + reads + writes, each once). */
  hitRate: number;
  readTokens: number;
  writeTokens: number;
  freshInputTokens: number;
  /** Cache reads on unpriced models, left out of the dollars. */
  unpricedReadTokens: number;
}

/**
 * From the engine's per-model cache summary. Older engines send none: then
 * only token counts are shown (their dollars inferred a price from total
 * spend, output included, which was wrong), so savings are zero.
 */
export function cacheFigures(cache: CacheSummary | undefined, hourly: Array<{ inputTokens: number; cacheReadTokens: number; cacheWriteTokens: number }>): CacheFigures {
  const c = cache ?? {
    freshInputTokens: hourly.reduce((s, h) => s + h.inputTokens, 0),
    readTokens: hourly.reduce((s, h) => s + h.cacheReadTokens, 0),
    writeTokens: hourly.reduce((s, h) => s + h.cacheWriteTokens, 0),
    readSavedMicros: 0, writePremiumMicros: 0, unpricedReadTokens: 0,
  };
  const all = c.freshInputTokens + c.readTokens + c.writeTokens;
  return {
    savedMicros: Math.max(0, c.readSavedMicros - c.writePremiumMicros),
    agentSavedMicros: c.agentSavedMicros ?? null,
    readSavedMicros: c.readSavedMicros,
    writePremiumMicros: c.writePremiumMicros,
    hitRate: all > 0 ? c.readTokens / all : 0,
    readTokens: c.readTokens,
    writeTokens: c.writeTokens,
    freshInputTokens: c.freshInputTokens,
    unpricedReadTokens: c.unpricedReadTokens,
  };
}

/** The viewer's YYYY-MM-DD from an ISO timestamp string. */
export function localDayFromTs(ts: string): string {
  return dayKey(Date.parse(ts));
}

/**
 * Local-date cutoff (YYYY-MM-DD) for an analytics range. An entry is in range
 * when its local YYYY-MM-DD is >= the returned cutoff.
 */
export function getCutoff(range: string, nowMs: number): string {
  const days = range === 'today' ? 0 : range === '7d' ? 6 : range === '30d' ? 29 : null;
  if (days === null) return '1970-01-01';
  // Calendar days, not 24-hour durations: DST changes the length of a day.
  return addDays(dayKey(nowMs), -days);
}

/**
 * The local day a range's totals actually start from, when the engine has
 * trimmed history the range asks for; null when the range is fully covered.
 * The engine keeps only its newest events, so a busy fleet's 7D or 30D
 * figures can cover far less than their label says.
 */
export function partialCoverageSince(
  range: string,
  coverage: { retainedSince?: string | null; historyTruncated?: boolean },
  nowMs: number,
): string | null {
  if (!coverage.historyTruncated || !coverage.retainedSince) return null;
  const since = localDayFromTs(coverage.retainedSince);
  return since > getCutoff(range, nowMs) ? since : null;
}

/** Audit entry types that record a context handover. */
export function isHandoverEntry(e: { type: string }): boolean {
  return e.type === 'handover' || e.type === 'self_handover' || e.type === 'paired_handover';
}

/** The agent a handover is attributed to: the outgoing one. */
export function handoverAgent(e: { agentId?: string; from?: unknown }): string {
  return (typeof e.from === 'string' && e.from) || e.agentId || '';
}

/**
 * Maps one audit entry to the savings inputs for its day. Run History and
 * Performance both go through this, so their savings can only differ by the
 * time window they cover, never by the math.
 */
export function auditSavingsEvent(e: { type: string; agentId?: string } & Record<string, unknown>, day: string): SavingsEvent {
  const isHandover = isHandoverEntry(e);
  return {
    day,
    agent: ((isHandover ? handoverAgent(e) : e.agentId) || '').toLowerCase(),
    isTask: e.type === 'task_complete',
    isHandover,
    handoverSaved: isHandover
      ? handoverSaved({ contextTokens: e.contextTokens as number | undefined, handoverDocTokens: e.handoverDocTokens as number | undefined })
      : 0,
    offloadSaved: e.type === 'context_offload'
      ? Math.max(0, ((e.contextTokens as number) ?? 0) - ((e.returnedTokens as number) ?? 0))
      : 0,
  };
}

export interface SavingsEvent {
  day: string;
  /** Attributed agent, lower-cased; '' when the event names none. */
  agent: string;
  isTask: boolean;
  isHandover: boolean;
  /** Tokens a handover saved before the task multiplier (see handoverSaved). */
  handoverSaved: number;
  /** Tokens a context offload kept out of the conversation. */
  offloadSaved: number;
}

/**
 * Estimated tokens saved, computed once per agent-day and then summed, so the
 * per-day totals and the per-agent rows are the same numbers cut two ways.
 *
 * A handover's saving is multiplied by the tasks it carried the context
 * across (tasks per handover, at least 1). That multiplier is not additive:
 * applying it per day for the totals but across the whole range for each
 * agent made the two disagree for the same scope (audit F15).
 */
export function agentDaySavings(events: SavingsEvent[]): { byDay: Map<string, number>; byAgent: Map<string, number> } {
  const buckets = new Map<string, { day: string; agent: string; tasks: number; handovers: number; hSaved: number; oSaved: number }>();
  for (const e of events) {
    const key = `${e.agent}\u0000${e.day}`;
    const b = buckets.get(key) ?? { day: e.day, agent: e.agent, tasks: 0, handovers: 0, hSaved: 0, oSaved: 0 };
    if (e.isTask) b.tasks++;
    if (e.isHandover) { b.handovers++; b.hSaved += e.handoverSaved; }
    b.oSaved += e.offloadSaved;
    buckets.set(key, b);
  }
  const byDay = new Map<string, number>();
  const byAgent = new Map<string, number>();
  for (const b of buckets.values()) {
    const saved = bucketSaved({ tasks: b.tasks, handovers: b.handovers, handoverSaved: b.hSaved, offloadSaved: b.oSaved });
    byDay.set(b.day, (byDay.get(b.day) ?? 0) + saved);
    if (b.agent) byAgent.set(b.agent, (byAgent.get(b.agent) ?? 0) + saved);
  }
  return { byDay, byAgent };
}

/**
 * One agent-day's estimated saving: each handover's saving times the tasks it
 * carried the context across (tasks per handover, at least 1), plus offloads,
 * minus the input spent redoing work after handovers (the engine's
 * redoTokens), never below zero. Mirrors the engine's savings.ts bucketSaved.
 */
function bucketSaved(b: { tasks: number; handovers: number; handoverSaved: number; offloadSaved: number; redoTokens?: number }): number {
  const perHandover = b.handovers > 0 ? Math.ceil(b.tasks / (b.handovers + 1)) : 0;
  return Math.max(0, b.handoverSaved * Math.max(perHandover, 1) + b.offloadSaved - (b.redoTokens ?? 0));
}

/**
 * One agent-day of the engine's audit_summary: the savings inputs, totalled
 * in SQL over the whole stored trail (Phase 1 spec H1), not over the newest
 * events the browser happened to fetch.
 */
export interface SavingsBucket {
  day: string; agent: string; used: number; tasks: number; handovers: number; handoverSaved: number; offloadSaved: number;
  /** Input spent redoing work after handovers; absent from engines before it was added. */
  redoTokens?: number;
}

/** Total tokens saved across buckets: the same per-agent-day math as agentDaySavings. */
export function savedFromBuckets(buckets: SavingsBucket[]): number {
  return buckets.reduce((sum, b) => sum + bucketSaved(b), 0);
}

/** The last `days` local days, oldest first, from engine buckets (zeros for days without any). */
export function dailySavingsFromBuckets(buckets: SavingsBucket[], days: number, nowMs: number): DaySavings[] {
  const used = new Map<string, number>();
  const saved = new Map<string, number>();
  for (const b of buckets) {
    used.set(b.day, (used.get(b.day) ?? 0) + b.used);
    saved.set(b.day, (saved.get(b.day) ?? 0) + bucketSaved(b));
  }
  const order = lastDays(days, nowMs);
  return order.map((day) => ({ day, used: used.get(day) ?? 0, saved: saved.get(day) ?? 0 }));
}

/** By agent rows from engine buckets: used and saved per agent, most tokens first; '' keeps unattributed tokens. */
export function agentTotalsFromBuckets(buckets: SavingsBucket[]): AgentTotals[] {
  const rows = new Map<string, AgentTotals>();
  for (const b of buckets) {
    if (!b.agent && !b.used) continue;
    const r = rows.get(b.agent) ?? { agent: b.agent, used: 0, saved: 0 };
    r.used += b.used;
    if (b.agent) r.saved += bucketSaved(b);
    rows.set(b.agent, r);
  }
  return [...rows.values()].sort((a, b) => b.used - a.used || a.agent.localeCompare(b.agent));
}

/** Tokens saved by a handover: compressed context minus the handover doc (default 300). */
export function handoverSaved(e: { contextTokens?: number; handoverDocTokens?: number }): number {
  const ctx = e.contextTokens ?? 0;
  const doc = e.handoverDocTokens ?? 300;
  return Math.max(0, ctx - doc);
}

/** Composite grouping key: day + agent + watch number. */
export function watchKey(day: string, agentId: string, watchNumber: number): string {
  return `${day}:${agentId}:${watchNumber}`;
}

/** An audit entry as the savings math reads it. */
type SavingsEntry = { type: string; timestamp: string; agentId?: string; tokensUsed?: number } & Record<string, unknown>;

/** One day of the Savings chart: tokens used with WhiteRoom, and tokens saved. */
export interface DaySavings { day: string; used: number; saved: number }

/**
 * The last `days` local days, oldest first, with tokens used and saved. Days
 * with no events are zeros, so the chart always shows every day of the window.
 * Saved uses the per-agent-day math (agentDaySavings), as Run History did.
 */
export function dailySavings(entries: SavingsEntry[], days: number, nowMs: number): DaySavings[] {
  const order = lastDays(days, nowMs);
  const first = order[0];
  const ranged = entries.map((e) => ({ e, day: localDayFromTs(e.timestamp) })).filter(({ day }) => day >= first);
  const used = new Map<string, number>();
  for (const { e, day } of ranged) if (e.tokensUsed) used.set(day, (used.get(day) ?? 0) + e.tokensUsed);
  const saved = agentDaySavings(ranged.map(({ e, day }) => auditSavingsEvent(e, day))).byDay;
  return order.map((day) => ({ day, used: used.get(day) ?? 0, saved: saved.get(day) ?? 0 }));
}

/** Tokens used and saved by one agent. */
export interface AgentTotals { agent: string; used: number; saved: number }
