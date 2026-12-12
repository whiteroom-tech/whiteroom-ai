// The org console's Controls tab (spec §3.3, §5.4), worked out from the
// engine snapshot: pure functions, no server imports, unit-tested. Read only:
// each fleet's owner changes its controls on that fleet's Controls page.
import { CATEGORY_ORDER } from '@/lib/controls-view';
import { isKnownRuleType, RULE_CATEGORY, RULE_LABELS, UNKNOWN_RULE } from '@/lib/governance';
import type { GovMode, SnapshotFleet } from '@/lib/org-snapshot';
import type { OverviewAgent } from '@/lib/org-overview';

/** One row of the grid: a control, as the fleet's Controls page names it. */
export interface ControlRow {
  key: string;
  label: string;
  /** The Controls page's heading for it; "Fleet settings" for One key per agent. */
  category: string;
  /** Rule types it covers; empty for One key per agent (a fleet setting, not a rule). */
  types: string[];
  /** Always shown, and counted when off where a regulation applies (spec §5.4). */
  core: boolean;
  /** What it does, in a line. */
  summary: string;
}

export const AGENT_KEY = 'agent_key';
const OTHER_ROW = 'other';
const FLEET_SETTINGS = 'Fleet settings';

/** The controls always shown: off in a regulated fleet, each counts (spec §5.4). */
export const CORE_CONTROLS: ControlRow[] = [
  { key: 'spend_cap', label: RULE_LABELS.spend_cap, category: RULE_CATEGORY.spend_cap, types: ['spend_cap'], core: true, summary: 'Caps what agents can spend.' },
  { key: 'keyword', label: RULE_LABELS.keyword, category: RULE_CATEGORY.keyword, types: ['keyword'], core: true, summary: 'Blocks or flags calls that contain words you list.' },
  { key: 'data_sending', label: 'Data sending', category: RULE_CATEGORY.send_limit, types: ['send_limit', 'outside_then_send'], core: true, summary: `${RULE_LABELS.send_limit}, and ${RULE_LABELS.outside_then_send.toLowerCase()}.` },
  { key: 'data_deletion', label: RULE_LABELS.data_deletion, category: RULE_CATEGORY.data_deletion, types: ['data_deletion'], core: true, summary: 'Stops agents deleting records without approval.' },
  { key: 'model_route', label: RULE_LABELS.model_route, category: RULE_CATEGORY.model_route, types: ['model_route'], core: true, summary: 'Sends calls to the model you choose.' },
];

const SUMMARY: Record<string, string> = {
  loop_breaker: 'Stops an agent that repeats itself.',
  model_allowlist: 'Lets agents call only the models you list.',
  tool_list: 'Lets agents use only the tools you list.',
  call_rate: 'Limits how often agents can call.',
  block_streak: 'Pauses an agent after repeated blocks.',
  trim_results: 'Trims old tool results to save tokens.',
  step_order: 'Makes agents take a step before another.',
  arg_limit: 'Limits the values a tool can be given.',
};

const RANK = (category: string) => {
  const i = CATEGORY_ORDER.indexOf(category);
  return i >= 0 ? i : category === FLEET_SETTINGS ? CATEGORY_ORDER.length : CATEGORY_ORDER.length + 1;
};

type Live = Extract<SnapshotFleet, { exists: true }>;
const live = (fleets: readonly SnapshotFleet[]): Live[] => fleets.filter((f): f is Live => f.exists);
const CORE_TYPES = new Set(CORE_CONTROLS.flatMap((c) => c.types));

/**
 * The grid's rows: the core controls always, then every other control that is
 * on in at least one fleet, grouped by the Controls page's headings. Rule
 * types this build doesn't know share one "Other rules" row.
 */
export function controlRows(fleets: readonly SnapshotFleet[]): ControlRow[] {
  const on = new Set<string>();
  let agentKey = false;
  for (const f of live(fleets)) {
    for (const c of f.controls) if (c.mode !== 'off') on.add(c.ruleType);
    if (f.agentKey !== 'off') agentKey = true;
  }
  const rows = [...CORE_CONTROLS];
  const unknown: string[] = [];
  for (const t of [...on].sort()) {
    if (CORE_TYPES.has(t)) continue;
    if (!isKnownRuleType(t)) { unknown.push(t); continue; }
    rows.push({ key: t, label: RULE_LABELS[t], category: RULE_CATEGORY[t], types: [t], core: false, summary: SUMMARY[t] ?? '' });
  }
  if (agentKey) rows.push({ key: AGENT_KEY, label: 'One key per agent', category: FLEET_SETTINGS, types: [], core: false, summary: 'Each agent calls with its own key.' });
  if (unknown.length) rows.push({ key: OTHER_ROW, label: UNKNOWN_RULE, category: 'Other', types: unknown, core: false, summary: 'Rules this version of the page can’t name.' });
  // Stable: the core order holds within a heading.
  return rows.map((r, i) => ({ r, i })).sort((a, b) => RANK(a.r.category) - RANK(b.r.category) || a.i - b.i).map((x) => x.r);
}

/** One control in one fleet. Counts are null for One key per agent: its refusals aren't recorded with the others. */
export interface ControlCell { mode: GovMode; rules: number | null; blocked: number | null; flagged: number | null; changed: number | null }

const strongest = (modes: GovMode[]): GovMode => (modes.includes('enforce') ? 'enforce' : modes.includes('watch') ? 'watch' : 'off');

export function cellOf(fleet: Live, row: ControlRow): ControlCell {
  if (row.key === AGENT_KEY) return { mode: fleet.agentKey, rules: null, blocked: null, flagged: null, changed: null };
  const cs = fleet.controls.filter((c) => row.types.includes(c.ruleType));
  const sum = (k: 'rules' | 'blocked' | 'flagged' | 'changed') => cs.reduce((t, c) => t + c[k], 0);
  return { mode: strongest(cs.map((c) => c.mode)), rules: sum('rules'), blocked: sum('blocked'), flagged: sum('flagged'), changed: sum('changed') };
}

/** Fleets where a regulation applies to at least one of the agents in view. */
export function regulatedFleets(agents: readonly OverviewAgent[]): Set<string> {
  return new Set(agents.filter((a) => a.regulations.length > 0).map((a) => a.fleetId));
}

/** Each core control that is off in a fleet where a regulation applies: the Overview strip's count and the Controls tab's list. */
export function offWhereRegulated(fleets: readonly SnapshotFleet[], agents: readonly OverviewAgent[]): Array<{ fleetId: string; row: ControlRow }> {
  const regulated = regulatedFleets(agents);
  const out: Array<{ fleetId: string; row: ControlRow }> = [];
  for (const f of live(fleets)) {
    if (!regulated.has(f.fleetId)) continue;
    for (const row of CORE_CONTROLS) if (cellOf(f, row).mode === 'off') out.push({ fleetId: f.fleetId, row });
  }
  return out;
}

export interface ControlTotals { enforced: number; watching: number; blocked: number; flagged: number; changed: number; enforcesNothing: number }

/** The tiles: cells on, and what the controls caught, across these fleets and rows. */
export function controlTotals(fleets: readonly SnapshotFleet[], rows: readonly ControlRow[]): ControlTotals {
  const t: ControlTotals = { enforced: 0, watching: 0, blocked: 0, flagged: 0, changed: 0, enforcesNothing: 0 };
  for (const f of live(fleets)) {
    let any = false;
    for (const row of rows) {
      const c = cellOf(f, row);
      if (c.mode === 'enforce') { t.enforced++; any = true; }
      if (c.mode === 'watch') t.watching++;
      t.blocked += c.blocked ?? 0;
      t.flagged += c.flagged ?? 0;
      t.changed += c.changed ?? 0;
    }
    if (!any) t.enforcesNothing++;
  }
  return t;
}

/** What one control caught across these fleets; null counts (One key per agent) stay null. */
export function caughtBy(fleets: readonly SnapshotFleet[], row: ControlRow): { blocked: number | null; flagged: number | null; changed: number | null } {
  if (row.key === AGENT_KEY) return { blocked: null, flagged: null, changed: null };
  const t = { blocked: 0, flagged: 0, changed: 0 };
  for (const f of live(fleets)) {
    const c = cellOf(f, row);
    t.blocked += c.blocked ?? 0;
    t.flagged += c.flagged ?? 0;
    t.changed += c.changed ?? 0;
  }
  return t;
}
