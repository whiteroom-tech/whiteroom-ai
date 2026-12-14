// Naming the person behind a control change. The engine records a dashboard
// change as by "user:<id>" (or "dashboard" before it learned the user); the
// dashboard keeps each person's name (lib/control-actions.ts, served by
// /api/fleet/control-actions). A user id is looked up directly; an older
// "dashboard" record is matched to a row by target and time.

import type { AgentHold } from '@/lib/whiteroom/types';

export interface ControlActor {
  action: string;
  agentId: string | null;
  ruleId: string | null;
  /** The account that acted: matches the engine's "user:<id>". */
  userId: string;
  by: string;
  at: string;
}

/** How far apart the engine's time and the dashboard's row can be and still be the same change. */
const SAME_CHANGE_MS = 2 * 60_000;

function gap(a: string, b: string): number {
  const d = Math.abs(new Date(a).getTime() - new Date(b).getTime());
  return Number.isFinite(d) ? d : Infinity;
}

/** The candidate closest in time to `at`, within the same-change window. */
function closest(rows: ControlActor[], at: string): ControlActor | undefined {
  let best: ControlActor | undefined;
  for (const r of rows) if (gap(r.at, at) <= SAME_CHANGE_MS && (!best || gap(r.at, at) < gap(best.at, at))) best = r;
  return best;
}

const USER = 'user:';

/** The name for an engine "user:<id>", from any row by that account; null when the record isn't one. */
export function userName(by: string, actions: ControlActor[]): string | null {
  if (!by.startsWith(USER)) return null;
  const id = by.slice(USER.length);
  return actions.find((a) => a.userId === id)?.by ?? 'a teammate';
}

const HOLD_ACTION: Record<AgentHold['state'], string> = { paused: 'pause_agent', stopped: 'stop_agent' };

/** "by R Haque", "by a rule", or "from the dashboard" when the person isn't known. */
export function holdWho(hold: AgentHold, agentId: string, actions: ControlActor[]): string {
  if (hold.by.startsWith('rule:')) return 'by a rule';
  const named = userName(hold.by, actions);
  if (named) return `by ${named}`;
  const row = closest(actions.filter((a) => a.agentId === agentId && a.action === HOLD_ACTION[hold.state]), hold.at);
  return row ? `by ${row.by}` : 'from the dashboard';
}

/** The person behind a rule-history entry, else the engine's own "by". */
export function historyWho(entry: { ruleId: string; time: string; by: string }, actions: ControlActor[]): string {
  const named = userName(entry.by, actions);
  if (named) return named;
  if (entry.by !== 'dashboard') return entry.by;
  return closest(actions.filter((a) => a.ruleId === entry.ruleId), entry.time)?.by ?? 'from the dashboard';
}

/** The dashboard's record of an org baseline sync (lib/org-baseline-sync.ts whoBodies). */
const ORG_SYNC = 'org_rules_sync';
/** The rule types an organization can set (org baseline spec §1). */
const ORG_RULE_TYPES: ReadonlySet<string> = new Set(['model_allowlist', 'spend_cap', 'keyword', 'loop_breaker', 'block_streak']);

/**
 * A rule change the organization made (org baseline rules): to a rule the org
 * sets now, one the engine says came from the org, or one the dashboard
 * recorded as an org sync of that very rule by the same account. A sync row
 * that names no rule counts only for the removal of a rule of a kind the org
 * sets, by that account, within the same-change window: never for an add or
 * an edit, or another kind of rule.
 */
export function isOrgChange(
  entry: { ruleId: string; ruleType?: string; time: string; by: string; description: string; after?: unknown },
  actions: ControlActor[],
  orgRuleIds: ReadonlySet<string>,
): boolean {
  if (orgRuleIds.has(entry.ruleId) || /set by the organization/i.test(entry.description)) return true;
  if (!entry.by.startsWith(USER)) return false;
  const id = entry.by.slice(USER.length);
  const syncs = actions.filter((a) => a.action === ORG_SYNC && a.userId === id);
  if (syncs.some((a) => a.ruleId === entry.ruleId)) return true;
  const removal = entry.after === null || (entry.after === undefined && /^(Removed|Deleted)\b/i.test(entry.description));
  return removal && !!entry.ruleType && ORG_RULE_TYPES.has(entry.ruleType) && !!closest(syncs.filter((a) => a.ruleId === null), entry.time);
}

/**
 * Who made an org change, for "Priya Shah (org admin) added Model allowlist.":
 * the server's label for that account (lib/org-baseline-view), else the
 * person's name when it is known, else "An org admin". Never another org's name.
 */
export function orgChangeWho(by: string, actions: ControlActor[], labels: Readonly<Record<string, string>>): string {
  const id = by.startsWith(USER) ? by.slice(USER.length) : null;
  if (id && labels[id]) return labels[id];
  const name = userName(by, actions);
  return name && name !== 'a teammate' ? name : 'An org admin';
}

/**
 * The person behind an agent change (pause, stop, removal): a "user:<id>" by
 * name, else, for a "dashboard" record or none, the dashboard row for that
 * agent and action closest in time and not already matched to another change.
 * Null when nobody can be named.
 */
export function agentChangeWho(change: { agentId: string; action: string; time: string; by?: string }, actions: ControlActor[], used?: Set<ControlActor>): string | null {
  const named = change.by ? userName(change.by, actions) : null;
  if (named) return named;
  // Only a dashboard change (or one with no "by", like a removal) is matched by time:
  // an API change is never credited to someone who acted nearby.
  if (change.by && change.by !== 'dashboard') return null;
  // Each dashboard row names one change at most (`used` collects the rows taken).
  const row = closest(actions.filter((a) => a.agentId === change.agentId && a.action === change.action && !used?.has(a)), change.time);
  if (row) used?.add(row);
  return row?.by ?? null;
}

/** The oldest time in a list, as ISO; undefined when empty. */
export function oldestTime(entries: { time: string }[]): string | undefined {
  const t = Math.min(...entries.map((e) => Date.parse(e.time)).filter(Number.isFinite));
  return Number.isFinite(t) ? new Date(t).toISOString() : undefined;
}

/** Who acted on this fleet since `since` (default: the server's 30 days). Empty on any failure: the page then says "dashboard" as before. */
export async function fetchControlActors(fleetId: string, since?: string): Promise<ControlActor[]> {
  try {
    // A little before the oldest change on screen, so its row is inside the window.
    const from = since && Number.isFinite(Date.parse(since)) ? `&since=${encodeURIComponent(new Date(Date.parse(since) - SAME_CHANGE_MS).toISOString())}` : '';
    const res = await fetch(`/api/fleet/control-actions?fleet_id=${encodeURIComponent(fleetId)}${from}`, { cache: 'no-store', credentials: 'same-origin' });
    if (!res.ok) return [];
    const data = (await res.json()) as { actions?: ControlActor[] };
    return Array.isArray(data.actions) ? data.actions : [];
  } catch {
    return [];
  }
}
