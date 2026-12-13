// The org console's Overview (spec §3.2), worked out from the engine snapshot
// and the register: pure functions, no server imports, so the tab can filter,
// trace and page on the client and every number here is unit-tested.
import type { ChartToken } from '@whiteroom/ui';
import type { OrgRegisterRow, OrgSetupRow, SnapshotFleet, ServedTag } from '@/lib/org-snapshot';
import { isPlatform, isRunsOn, PLATFORM_LABEL, setupLabel } from '@/lib/agent-setup';
import { offWhereRegulated } from '@/lib/org-controls';
import { rated, testedAt } from '@/lib/org-scope';
import { DECISION_ROLE_LABEL, type DecisionRole } from '@/lib/agent-register';

/** Where a fact comes from (spec D6). */
export type Source = 'seen' | 'fleet_setting' | 'inferred' | 'told' | 'none';

export const SOURCE_LABEL: Record<Source, string> = {
  seen: 'Seen', fleet_setting: 'Fleet setting', inferred: 'Inferred', told: 'Told', none: 'Not told',
};

/** Model providers, in the map's order, each with its WhiteRoom chart colour. */
export const PROVIDERS = ['Anthropic', 'OpenAI', 'Azure OpenAI', 'AWS Bedrock', 'Open source', 'Other'] as const;
export type Provider = (typeof PROVIDERS)[number];
export const PROVIDER_TOKEN: Record<Provider, ChartToken> = {
  Anthropic: 'chart-1', OpenAI: 'chart-3', 'Azure OpenAI': 'chart-4', 'AWS Bedrock': 'chart-2', 'Open source': 'chart-5', Other: 'chart-neutral',
};

const AZURE = new Set(['azure-openai', 'foundry', 'foundry-entra']);
const AWS = new Set(['bedrock', 'bedrock-mantle', 'bedrock-sigv4']);

/** Azure and Bedrock by the route the call took (the customer's own cloud); otherwise who made the model. */
export function providerOf(provider: string, maker: string): Provider {
  if (AZURE.has(provider)) return 'Azure OpenAI';
  if (AWS.has(provider)) return 'AWS Bedrock';
  return maker === 'Anthropic' || maker === 'OpenAI' || maker === 'Open source' ? maker : 'Other';
}

export const NOT_TOLD = 'Not told yet';

export interface AgentModel {
  provider: Provider;
  model: string;
  calls: number;
  costMicros: number;
  /** Of the agent's calls, 0–1. */
  share: number;
  servedFrom: string;
  servedTag: ServedTag;
}

export interface OverviewAgent {
  /** Unique across the org: fleet and agent id. */
  key: string;
  agentId: string | null;
  /** As shown: the agent id, or "Unnamed agent". */
  name: string;
  fleetId: string;
  calls: number;
  costMicros: number;
  lastCallHour: string | null;
  models: AgentModel[];
  /** Told only (agent_setup, P4); none until then. */
  runsOn: { value: string; source: Source };
  platform: { value: string; source: Source };
  risk: 'low' | 'medium' | 'high' | null;
  /** Marked Retired in its register: kept on the map while it calls, left out of risk (as the fleet's own export does). */
  retired: boolean;
  /** Its part in decisions, from the register, as a label ("Automates"); null when not told. */
  decisionRole: string | null;
  lastTestedOn: string | null;
  evidenceCount: number;
  /** Ids of the regulations that apply to it: its fleet's packs, less those the engine says don't apply where it operates. */
  regulations: string[];
}

/** An agent's key in the Overview: its fleet and id (null: calls that named no agent). */
export const keyOf = (fleetId: string, agentId: string | null) => `${fleetId}\u0000${agentId ?? ''}`;
const RISKS = new Set(['low', 'medium', 'high']);

/** A told answer as its label ("Other: Snowflake"), or null when that one wasn't told or isn't a known value. */
function toldLabel(s: OrgSetupRow, kind: 'runsOn' | 'platform'): string | null {
  const v = s[kind];
  if (kind === 'runsOn' ? !isRunsOn(v) : !isPlatform(v)) return null;
  return setupLabel(kind, { runsOn: isRunsOn(s.runsOn) ? s.runsOn : null, platform: isPlatform(s.platform) ? s.platform : null, note: s.note });
}

/** Platform when not told: AWS from Bedrock calls, Microsoft from Azure OpenAI calls, shown as Inferred. */
function inferPlatform(models: AgentModel[]): { value: string; source: Source } {
  const top = [...models].sort((a, b) => b.calls - a.calls)[0];
  // The told labels, so an inferred platform and a told one land in the same map box.
  if (top?.provider === 'AWS Bedrock') return { value: PLATFORM_LABEL.aws, source: 'inferred' };
  if (top?.provider === 'Azure OpenAI') return { value: PLATFORM_LABEL.microsoft_365, source: 'inferred' };
  return { value: NOT_TOLD, source: 'none' };
}

/**
 * Every agent the org's fleets know (spec §3.2.7): the snapshot's agents
 * (known, called in the window, or unnamed calls) plus register entries the
 * snapshot doesn't name. A fleet the engine doesn't know isn't shown, so
 * adds none. A fleet that couldn't answer (`unavailable`) or was capped
 * (`truncated`) adds none either: the page says so, and "No calls" would be
 * wrong for them.
 */
export function buildAgents(fleets: readonly SnapshotFleet[], register: readonly OrgRegisterRow[], unavailable: readonly string[] = [], setup: readonly OrgSetupRow[] = []): OverviewAgent[] {
  const reg = new Map(register.map((r) => [keyOf(r.fleetId, r.agentId), r]));
  const told = new Map(setup.map((s) => [keyOf(s.fleetId, s.agentId), s]));
  const packsOf = new Map(fleets.map((f) => [f.fleetId, f.exists ? f.packs : []]));
  const live = new Set(fleets.filter((f) => f.exists && !f.truncated).map((f) => f.fleetId));
  const down = new Set(unavailable);
  const regulationsOf = (fleetId: string, agentId: string | null) => {
    const ids = new Set<string>();
    for (const p of packsOf.get(fleetId) ?? []) {
      const not = new Set(agentId === null ? [] : p.notApplying[agentId] ?? []);
      for (const r of p.regulations) if (!not.has(r.id)) ids.add(r.id);
    }
    return [...ids];
  };
  const out = new Map<string, OverviewAgent>();
  const make = (fleetId: string, agentId: string | null, calls: number, costMicros: number, lastCallHour: string | null, models: AgentModel[]): OverviewAgent => {
    const r = agentId === null ? undefined : reg.get(keyOf(fleetId, agentId));
    const s = agentId === null ? undefined : told.get(keyOf(fleetId, agentId));
    const runsOn = s && toldLabel(s, 'runsOn');
    const platform = s && toldLabel(s, 'platform');
    return {
      key: keyOf(fleetId, agentId), agentId, name: agentId ?? 'Unnamed agent', fleetId, calls, costMicros, lastCallHour, models,
      runsOn: runsOn ? { value: runsOn, source: 'told' } : { value: NOT_TOLD, source: 'none' },
      platform: platform ? { value: platform, source: 'told' } : inferPlatform(models),
      risk: r && r.riskRating && RISKS.has(r.riskRating) ? (r.riskRating as OverviewAgent['risk']) : null,
      retired: r?.status === 'retired',
      decisionRole: r?.decisionRole && Object.hasOwn(DECISION_ROLE_LABEL, r.decisionRole) ? DECISION_ROLE_LABEL[r.decisionRole as DecisionRole] : null,
      lastTestedOn: r?.lastTestedOn ?? null,
      evidenceCount: r?.evidenceCount ?? 0,
      regulations: regulationsOf(fleetId, agentId),
    };
  };
  for (const f of fleets) {
    if (!f.exists) continue;
    for (const a of f.agents) {
      const calls = a.models.reduce((t, m) => t + m.calls, 0);
      const cost = a.models.reduce((t, m) => t + m.costMicros, 0);
      const models = a.models.map((m) => ({
        provider: providerOf(m.provider, m.maker), model: m.model ?? m.provider, calls: m.calls, costMicros: m.costMicros,
        share: calls > 0 ? m.calls / calls : 1 / a.models.length, servedFrom: m.servedFrom, servedTag: m.servedTag,
      })).sort((x, y) => y.calls - x.calls);
      const ag = make(f.fleetId, a.agentId, calls, cost, a.lastCallHour, models);
      out.set(ag.key, ag);
    }
  }
  for (const r of register) {
    // A retired entry with no calls is gone: nothing to show or rate.
    if (!live.has(r.fleetId) || down.has(r.fleetId) || r.status === 'retired') continue;
    const k = keyOf(r.fleetId, r.agentId);
    if (!out.has(k)) out.set(k, make(r.fleetId, r.agentId, 0, 0, null, []));
  }
  return [...out.values()];
}

const DAYS_90 = 90 * 86_400_000;

/** No test in the last 90 days. A test date that doesn't parse counts as untested, so a bad value shows a gap rather than hiding one. */
export const untested90 = (a: OverviewAgent, now: number) => {
  const at = testedAt(a.lastTestedOn);
  return at === null || now - at > DAYS_90;
};

/** Why an agent's register record falls short (spec 3.4 gap rule), whether or not a regulation applies; or null. */
export function gapOf(a: OverviewAgent, now: number): string | null {
  if (!a.risk) return 'No risk rating';
  if (a.risk === 'low') return null;
  if (untested90(a, now)) return 'Not tested in 90 days';
  if (a.evidenceCount === 0) return 'No evidence on file';
  return null;
}

/**
 * Nothing on record about where a named agent runs: neither told (P4) nor
 * inferred from its endpoint. Unnamed calls can't be told, so never count.
 */
export const notTold = (a: OverviewAgent) => a.agentId !== null && a.runsOn.source === 'none' && a.platform.source === 'none';

export interface Tiles {
  agents: number;
  multiModel: number;
  providers: number;
  models: number;
  calls: number;
  costMicros: number;
  notTold: number;
}

export function tiles(agents: readonly OverviewAgent[]): Tiles {
  const providers = new Set<string>(), models = new Set<string>();
  for (const a of agents) for (const m of a.models) { providers.add(m.provider); models.add(m.model); }
  return {
    agents: agents.length,
    multiModel: agents.filter((a) => a.models.length > 1).length,
    providers: providers.size,
    models: models.size,
    calls: agents.reduce((t, a) => t + a.calls, 0),
    costMicros: agents.reduce((t, a) => t + a.costMicros, 0),
    notTold: agents.filter(notTold).length,
  };
}


export interface RiskStrip { high: number; highStale: number; gaps: number; regulations: number; controlsOff: number }

/**
 * The Risk and controls strip, for the agents and fleets in view: high-risk
 * agents, agents with a gap (the same count as Risk and compliance's Gaps),
 * the regulations that apply, and core controls off in fleets where one applies.
 */
export function riskStrip(agents: readonly OverviewAgent[], fleets: readonly SnapshotFleet[], now: number): RiskStrip {
  const named = rated(agents);
  const high = named.filter((a) => a.risk === 'high');
  return {
    high: high.length,
    highStale: high.filter((a) => untested90(a, now)).length,
    gaps: named.filter((a) => gapOf(a, now)).length,
    regulations: new Set(named.flatMap((a) => a.regulations)).size,
    controlsOff: offWhereRegulated(fleets, agents).length,
  };
}

// -- The map (spec §3.2.5) --

export type Metric = 'agents' | 'calls' | 'spend';
export const COLUMNS = [
  { key: 'runsOn', label: 'Agent runs on', source: 'You told us' },
  { key: 'platform', label: 'Platform', source: 'You told us, or inferred' },
  { key: 'provider', label: 'Model provider', source: 'Seen by WhiteRoom' },
  { key: 'model', label: 'Model', source: 'Seen by WhiteRoom' },
] as const;
export type ColumnKey = (typeof COLUMNS)[number]['key'];
export interface MapPick { col: ColumnKey; key: string }

// -- Groups (agent field spec §3.2): each agent in exactly one group per grouping --

export type GroupBy = 'fleet' | 'runsOn' | 'provider' | 'risk';
export const GROUP_BY_LABEL: Record<GroupBy, string> = { fleet: 'Fleet', runsOn: 'Agent runs on', provider: 'Model provider', risk: 'Risk' };
/** The provider group for an agent with no calls in the window (register only). */
export const NO_CALLS = 'No calls';
export type RiskGroup = 'high' | 'unrated' | 'gap' | 'ok' | 'out';
export const RISK_GROUPS: readonly RiskGroup[] = ['high', 'unrated', 'gap', 'ok', 'out'];
export const RISK_GROUP_LABEL: Record<RiskGroup, string> = {
  high: 'High risk', unrated: 'Not rated', gap: 'Compliance gap', ok: 'No issues', out: 'Not in the risk count',
};

/** Its main provider: the one with the most calls (models are sorted by calls); null with no calls. */
export const mainProvider = (a: OverviewAgent): Provider | null => a.models[0]?.provider ?? null;

/**
 * Its risk group, never more than one. Unnamed calls and retired agents are
 * outside the risk count (as riskStrip and Risk and compliance leave them out).
 * Not rated comes before Compliance gap, though gapOf calls it a gap too, so
 * the groups don't overlap.
 */
export function riskGroupOf(a: OverviewAgent, now: number): RiskGroup {
  if (a.agentId === null || a.retired) return 'out';
  if (a.risk === 'high') return 'high';
  if (!a.risk) return 'unrated';
  return gapOf(a, now) ? 'gap' : 'ok';
}

/** The group an agent falls in under a grouping. */
export function groupKeyOf(a: OverviewAgent, by: GroupBy, now: number): string {
  if (by === 'fleet') return a.fleetId;
  if (by === 'runsOn') return a.runsOn.value;
  if (by === 'provider') return mainProvider(a) ?? NO_CALLS;
  return riskGroupOf(a, now);
}

/** What a map box, a breakdown bar, a fleet or a field group picks. */
export type Pick = MapPick | { col: 'fleet'; key: string } | { col: 'group'; by: GroupBy; key: string };
export const isColumnPick = (p: Pick | null): p is MapPick => !!p && p.col !== 'fleet' && p.col !== 'group';

export const samePick = (a: Pick | null, b: Pick) => !!a && a.col === b.col && a.key === b.key && (a.col !== 'group' || (b.col === 'group' && a.by === b.by));

/** What the search looks in: name, fleet, platform, models and providers, lower case. */
export const searchText = (a: OverviewAgent) => `${a.name} ${a.fleetId} ${a.platform.value} ${a.models.map((m) => `${m.model} ${m.provider}`).join(' ')}`.toLowerCase();

/** One search for the field and the table. */
export function agentSearch(a: OverviewAgent, q: string): boolean {
  const s = q.trim().toLowerCase();
  return !s || searchText(a).includes(s);
}

/** One flow per agent per model, weighted by the metric times that model's share of the agent's calls. */
export interface Flow { agent: OverviewAgent; m: AgentModel; runsOn: string; platform: string; provider: string; model: string; w: number }

/** A model's weight under the metric: its share of its agent (so each agent weighs 1), its calls, or its spend. */
export const weightOf = (metric: Metric, m: AgentModel) => (metric === 'agents' ? m.share : metric === 'calls' ? m.calls : m.costMicros);

export function flowsOf(agents: readonly OverviewAgent[], metric: Metric): Flow[] {
  const out: Flow[] = [];
  for (const a of agents) for (const m of a.models) {
    const w = weightOf(metric, m);
    if (w > 0) out.push({ agent: a, m, runsOn: a.runsOn.value, platform: a.platform.value, provider: m.provider, model: m.model, w });
  }
  return out;
}

export const MAP_H = 440;
const MAP_GAP = 12;
/** Each column's left edge on the 1000-wide drawing; a box is 9 wide. */
export const MAP_X = [0, 330, 661, 991] as const;
const CAP = 6;
/** An opened column shows at most this many; the rest stay in Other, which then points to the table. */
const OPEN_CAP = 10;
/** The fold bucket's key: can't clash with a real value (a provider or model may be called "Other"). */
export const OTHER = '\u0000other';

export interface MapNode {
  col: ColumnKey;
  ci: number;
  key: string;
  label: string;
  /** Distinct agents in the box: nothing counted twice. */
  agents: number;
  /** Platform column: agents whose platform is inferred, and their part of v (the hatch). */
  inferred: number;
  inferredV: number;
  v: number;
  /** The part of v that the pick traces. */
  picked: number;
  y: number;
  h: number;
  /** Where its label sits, kept 40 apart. */
  labelY: number;
  /** "Other N": the folded values. */
  other: string[] | null;
  /** Other opens on click; false once its column is open (the rest are in the table). */
  openable: boolean;
}
export interface MapLink { d: string; width: number; provider: Provider; hi: boolean }
export interface FlowMap { nodes: MapNode[]; links: MapLink[]; total: number }

/** A flow matches the pick when its value in that column is the picked one. */
export const flowMatches = (f: Flow, pick: MapPick | null) => !pick || f[pick.col] === pick.key;
/** An agent matches when any of its models (provider, model) or its own value (the rest) is the picked one. */
export const agentMatches = (a: OverviewAgent, pick: Pick | null, now = 0) =>
  !pick || (pick.col === 'fleet' ? a.fleetId === pick.key
    : pick.col === 'group' ? groupKeyOf(a, pick.by, now) === pick.key
    : pick.col === 'provider' ? a.models.some((m) => m.provider === pick.key)
    : pick.col === 'model' ? a.models.some((m) => m.model === pick.key)
    : a[pick.col].value === pick.key);

/** Lays the map out: top 6 per column (the rest fold into Other until opened), boxes sized by the metric, ribbons between neighbours. */
export function buildMap(flows: readonly Flow[], pick: MapPick | null, open: ReadonlySet<ColumnKey>): FlowMap {
  const keep = new Map<ColumnKey, { list: string[]; other: string[] }>();
  for (const c of COLUMNS) {
    const sums = new Map<string, number>();
    for (const f of flows) sums.set(f[c.key], (sums.get(f[c.key]) ?? 0) + f.w);
    const order = (k: string) => (c.key === 'provider' ? PROVIDERS.indexOf(k as Provider) : k === NOT_TOLD ? 1e9 : -(sums.get(k) ?? 0));
    const present = [...sums.keys()].sort((x, y) => order(x) - order(y) || x.localeCompare(y));
    const cap = open.has(c.key) ? OPEN_CAP : CAP;
    if (present.length <= cap) { keep.set(c.key, { list: present, other: [] }); continue; }
    const top = new Set([...present].sort((x, y) => (sums.get(y) ?? 0) - (sums.get(x) ?? 0)).slice(0, cap - 1));
    keep.set(c.key, { list: [...present.filter((k) => top.has(k)), OTHER], other: present.filter((k) => !top.has(k)) });
  }
  const nodeOf = (ck: ColumnKey, f: Flow) => (keep.get(ck)!.other.includes(f[ck]) ? OTHER : f[ck]);
  const total = flows.reduce((t, f) => t + f.w, 0);
  const k = total > 0 ? Math.min(...COLUMNS.map((c) => (MAP_H - MAP_GAP * Math.max(0, keep.get(c.key)!.list.length - 1)) / total)) : 0;

  const nodes: MapNode[] = [];
  const at = new Map<string, MapNode>();
  COLUMNS.forEach((c, ci) => {
    const list = keep.get(c.key)!.list;
    const info = list.map((key) => {
      const fs = flows.filter((f) => nodeOf(c.key, f) === key);
      const ids = new Set(fs.map((f) => f.agent.key));
      const inf = c.key === 'platform' ? fs.filter((f) => f.agent.platform.source === 'inferred') : [];
      const inferred = new Set(inf.map((f) => f.agent.key)).size, inferredV = inf.reduce((t, f) => t + f.w, 0);
      return { key, v: fs.reduce((t, f) => t + f.w, 0), picked: pick ? fs.filter((f) => flowMatches(f, pick)).reduce((t, f) => t + f.w, 0) : 0, agents: ids.size, inferred, inferredV };
    });
    let y = (MAP_H - (info.reduce((t, i) => t + i.v, 0) * k + MAP_GAP * (list.length - 1))) / 2;
    const col: MapNode[] = [];
    for (const i of info) {
      const h = Math.max(i.v * k, 3);
      const other = i.key === OTHER ? keep.get(c.key)!.other : null;
      const n: MapNode = { col: c.key, ci, key: i.key, label: other ? `Other ${other.length}` : i.key, agents: i.agents, inferred: i.inferred, inferredV: i.inferredV, v: i.v, picked: i.picked, y, h, labelY: y + h / 2, other, openable: !!other && !open.has(c.key) };
      col.push(n); at.set(`${c.key}|${i.key}`, n);
      y += h + MAP_GAP;
    }
    // Labels at least 40 apart, inside the map.
    const ys = col.map((n) => n.labelY);
    for (let j = 1; j < ys.length; j++) ys[j] = Math.max(ys[j], ys[j - 1] + 40);
    if (ys.length) ys[ys.length - 1] = Math.min(ys[ys.length - 1], MAP_H - 20);
    for (let j = ys.length - 2; j >= 0; j--) ys[j] = Math.min(ys[j], ys[j + 1] - 40);
    col.forEach((n, j) => { n.labelY = Math.max(ys[j], 20); });
    nodes.push(...col);
  });

  const links: MapLink[] = [];
  for (let ci = 0; ci < COLUMNS.length - 1; ci++) {
    const a = COLUMNS[ci].key, b = COLUMNS[ci + 1].key;
    const groups = new Map<string, { s: string; t: string; p: Provider; v: number; sv: number; o: number; i: number }>();
    for (const f of flows) {
      const s = nodeOf(a, f), t = nodeOf(b, f), gk = `${s}|${t}|${f.m.provider}`;
      const g = groups.get(gk) ?? groups.set(gk, { s, t, p: f.m.provider, v: 0, sv: 0, o: 0, i: 0 }).get(gk)!;
      g.v += f.w;
      if (pick && flowMatches(f, pick)) g.sv += f.w;
    }
    const oa = keep.get(a)!.list, ob = keep.get(b)!.list, po = (p: Provider) => PROVIDERS.indexOf(p);
    const gl = [...groups.values()];
    const out = new Map<string, number>(), inn = new Map<string, number>();
    [...gl].sort((x, y) => oa.indexOf(x.s) - oa.indexOf(y.s) || ob.indexOf(x.t) - ob.indexOf(y.t) || po(x.p) - po(y.p))
      .forEach((g) => { g.o = out.get(g.s) ?? 0; out.set(g.s, g.o + g.v * k); });
    [...gl].sort((x, y) => ob.indexOf(x.t) - ob.indexOf(y.t) || oa.indexOf(x.s) - oa.indexOf(y.s) || po(x.p) - po(y.p))
      .forEach((g) => { g.i = inn.get(g.t) ?? 0; inn.set(g.t, g.i + g.v * k); });
    const x0 = MAP_X[ci] + 9, x1 = MAP_X[ci + 1], xm = (x0 + x1) / 2;
    const path = (t0: number, t1: number, w: number) => {
      const y0 = (t0 + w / 2).toFixed(1), y1 = (t1 + w / 2).toFixed(1);
      return `M${x0},${y0} C${xm},${y0} ${xm},${y1} ${x1},${y1}`;
    };
    for (const g of gl) {
      const sN = at.get(`${a}|${g.s}`)!, tN = at.get(`${b}|${g.t}`)!;
      links.push({ d: path(sN.y + g.o, tN.y + g.i, g.v * k), width: Math.max(g.v * k, 1), provider: g.p, hi: false });
      if (pick && g.sv > 0) links.push({ d: path(sN.y + g.o, tN.y + g.i, g.sv * k), width: Math.max(g.sv * k, 1.5), provider: g.p, hi: true });
    }
  }
  return { nodes, links, total };
}

// -- The table (spec §3.2.7) --

export type Quick = 'all' | 'none' | 'inferred' | 'multi' | 'high';
export type SortKey = 'name' | 'calls' | 'spend' | 'last';

/**
 * `now` decides risk groups (a group pick by risk). High risk lists the
 * agents the "high-risk agents" count above counts: rated high, named and
 * not retired (riskGroupOf), on both Overviews; it used to list retired
 * agents rated high too, so the list and the count could disagree.
 */
export function tableRows(agents: readonly OverviewAgent[], pick: Pick | null, quick: Quick, q: string, sort: SortKey, dir: 1 | -1, now = 0): OverviewAgent[] {
  const rows = agents
    .filter((a) => agentMatches(a, pick, now))
    .filter((a) => quick === 'all' || (quick === 'none' ? notTold(a) : quick === 'inferred' ? a.platform.source === 'inferred' : quick === 'high' ? riskGroupOf(a, now) === 'high' : a.models.length > 1))
    .filter((a) => agentSearch(a, q));
  const val = (a: OverviewAgent): string | number =>
    sort === 'name' ? a.name.toLowerCase() : sort === 'calls' ? a.calls : sort === 'spend' ? a.costMicros : a.lastCallHour ?? '';
  return rows.sort((x, y) => (val(x) > val(y) ? 1 : val(x) < val(y) ? -1 : x.key.localeCompare(y.key)) * dir);
}

/** "this hour", "3 hr ago", "2 days ago", or "No calls" for an agent idle in the window. */
export function lastCallText(hour: string | null, now: number): string {
  if (!hour) return 'No calls';
  const hrs = Math.floor((now - Date.parse(hour)) / 3_600_000);
  if (hrs < 1) return 'this hour';
  if (hrs < 24) return `${hrs} hr ago`;
  const d = Math.floor(hrs / 24);
  return d === 1 ? 'yesterday' : `${d} days ago`;
}

// -- Breakdown bars (agent field spec §3.3) --

export type BreakBy = 'fleet' | ColumnKey;
export const BREAK_BY_LABEL: Record<BreakBy, string> = { fleet: 'Fleet', runsOn: 'Agent runs on', platform: 'Platform', provider: 'Model provider', model: 'Model' };
export interface Bar {
  key: string;
  /** Total under the metric. */
  v: number;
  /** Distinct agents in it. */
  agents: number;
  /** By provider; 'none' is agents with no calls (sized by Agents only). */
  parts: Map<Provider | 'none', number>;
  /** Platform only: agents whose platform is inferred. */
  inferred: number;
  /** Fleet only: the engine couldn't answer for it. */
  down: boolean;
}

/**
 * One bar per value, largest first. Agents with no calls in the window still
 * count when sized by Agents: under their own value (fleet, runs on,
 * platform) or as "No calls" (provider, model). Fleet bars come from the
 * fleets in scope, so a fleet with no calls or one that couldn't answer
 * still has its row, as the Fleets view had.
 */
export function barsOf(agents: readonly OverviewAgent[], by: BreakBy, metric: Metric, fleets: readonly string[] = [], down: ReadonlySet<string> = new Set()): Bar[] {
  const bars = new Map<string, Bar & { ids: Set<string>; inf: Set<string> }>();
  const bar = (key: string) => bars.get(key) ?? bars.set(key, { key, v: 0, agents: 0, parts: new Map(), inferred: 0, down: false, ids: new Set(), inf: new Set() }).get(key)!;
  if (by === 'fleet') for (const f of fleets) bar(f).down = down.has(f);
  const valueOf = (a: OverviewAgent, m: AgentModel | null) =>
    by === 'fleet' ? a.fleetId : by === 'runsOn' ? a.runsOn.value : by === 'platform' ? a.platform.value : m ? (by === 'provider' ? m.provider : m.model) : NO_CALLS;
  const add = (a: OverviewAgent, key: string, part: Provider | 'none', w: number) => {
    const b = bar(key);
    b.v += w; b.parts.set(part, (b.parts.get(part) ?? 0) + w); b.ids.add(a.key);
    if (by === 'platform' && a.platform.source === 'inferred') b.inf.add(a.key);
  };
  for (const a of agents) {
    if (a.models.length === 0) { if (metric === 'agents') add(a, valueOf(a, null), 'none', 1); continue; }
    for (const m of a.models) { const w = weightOf(metric, m); if (w > 0) add(a, valueOf(a, m), m.provider, w); }
  }
  return [...bars.values()]
    .map(({ ids, inf, ...b }) => ({ ...b, agents: ids.size, inferred: inf.size }))
    .sort((x, y) => Number(x.down) - Number(y.down) || y.v - x.v || (x.key === NOT_TOLD ? 1 : 0) - (y.key === NOT_TOLD ? 1 : 0) || x.key.localeCompare(y.key));
}

/** What clicking a bar picks: its fleet, its column value, or the No calls group. */
export function barPick(by: BreakBy, key: string): Pick {
  if (by === 'fleet') return { col: 'fleet', key };
  if (key === NO_CALLS && (by === 'provider' || by === 'model')) return { col: 'group', by: 'provider', key: NO_CALLS };
  return { col: by, key };
}
