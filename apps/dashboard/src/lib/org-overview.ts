// The org console's Overview (spec §3.2), worked out from the engine snapshot
// and the register: pure functions, no server imports, so the tab can filter,
// trace and page on the client and every number here is unit-tested.
import type { ChartToken } from '@whiteroom/ui';
import type { GovMode, OrgRegisterRow, SnapshotFleet, ServedTag } from '@/lib/org-snapshot';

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
  lastTestedOn: string | null;
  evidenceCount: number;
  /** The fleet has an industry pack on. */
  regulated: boolean;
}

export interface FleetMeta { fleetId: string; label: string | null; ownerEmail: string | null }

const keyOf = (fleetId: string, agentId: string | null) => `${fleetId}\u0000${agentId ?? ''}`;
const RISKS = new Set(['low', 'medium', 'high']);

/** Platform when not told: AWS from Bedrock calls, Microsoft from Azure calls, shown as Inferred. */
function inferPlatform(models: AgentModel[]): { value: string; source: Source } {
  const top = [...models].sort((a, b) => b.calls - a.calls)[0];
  if (top?.provider === 'AWS Bedrock') return { value: 'AWS', source: 'inferred' };
  if (top?.provider === 'Azure OpenAI') return { value: 'Microsoft 365', source: 'inferred' };
  return { value: NOT_TOLD, source: 'none' };
}

/**
 * Every agent the org's fleets know (spec §3.2.7): the snapshot's agents
 * (known, called in the window, or unnamed calls) plus register entries the
 * snapshot doesn't name. Fleets the engine doesn't know or couldn't answer
 * for contribute only their register entries' names, with no calls.
 */
export function buildAgents(fleets: readonly SnapshotFleet[], register: readonly OrgRegisterRow[]): OverviewAgent[] {
  const reg = new Map(register.map((r) => [keyOf(r.fleetId, r.agentId), r]));
  const regulatedFleets = new Set(fleets.filter((f) => f.exists && f.packs.length > 0).map((f) => f.fleetId));
  const out = new Map<string, OverviewAgent>();
  const make = (fleetId: string, agentId: string | null, calls: number, costMicros: number, lastCallHour: string | null, models: AgentModel[]): OverviewAgent => {
    const r = agentId === null ? undefined : reg.get(keyOf(fleetId, agentId));
    return {
      key: keyOf(fleetId, agentId), agentId, name: agentId ?? 'Unnamed agent', fleetId, calls, costMicros, lastCallHour, models,
      runsOn: { value: NOT_TOLD, source: 'none' },
      platform: inferPlatform(models),
      risk: r && r.riskRating && RISKS.has(r.riskRating) ? (r.riskRating as OverviewAgent['risk']) : null,
      lastTestedOn: r?.lastTestedOn ?? null,
      evidenceCount: r?.evidenceCount ?? 0,
      regulated: regulatedFleets.has(fleetId),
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
    const k = keyOf(r.fleetId, r.agentId);
    if (!out.has(k)) out.set(k, make(r.fleetId, r.agentId, 0, 0, null, []));
  }
  return [...out.values()];
}

const DAYS_90 = 90 * 86_400_000;

/** Why an agent's record falls short where a regulation applies, or null. */
export function gapOf(a: OverviewAgent, now: number): string | null {
  if (!a.risk) return 'No risk rating';
  if (a.risk === 'low') return null;
  if (!a.lastTestedOn || now - Date.parse(a.lastTestedOn) > DAYS_90) return 'Not tested in 90 days';
  if (a.evidenceCount === 0) return 'No evidence on file';
  return null;
}

export const notTold = (a: OverviewAgent) => a.runsOn.source === 'none' || a.platform.source === 'none';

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

/** The controls always shown on the Controls tab (spec §5.4); a regulated fleet with one off is a gap. */
export const CORE_CONTROLS: Array<{ label: string; types: string[] }> = [
  { label: 'Spend limits', types: ['spend_cap'] },
  { label: 'Keyword rules', types: ['keyword'] },
  { label: 'Data sending', types: ['send_limit', 'outside_then_send'] },
  { label: 'Data deletion', types: ['data_deletion'] },
  { label: 'Model routing', types: ['model_route'] },
];

export interface RiskStrip { high: number; highStale: number; gaps: number; regulations: number; controlsOff: number }

/** The Risk and controls strip: high-risk agents, compliance gaps where a regulation applies, core controls off in regulated fleets. */
export function riskStrip(agents: readonly OverviewAgent[], fleets: readonly SnapshotFleet[], now: number): RiskStrip {
  const high = agents.filter((a) => a.risk === 'high');
  const regs = new Set<string>();
  let controlsOff = 0;
  for (const f of fleets) {
    if (!f.exists || f.packs.length === 0) continue;
    for (const p of f.packs) for (const r of p.regulations) regs.add(r.id);
    const mode = (types: string[]): GovMode => {
      const modes = f.controls.filter((c) => types.includes(c.ruleType)).map((c) => c.mode);
      return modes.includes('enforce') ? 'enforce' : modes.includes('watch') ? 'watch' : 'off';
    };
    controlsOff += CORE_CONTROLS.filter((c) => mode(c.types) === 'off').length;
  }
  return {
    high: high.length,
    highStale: high.filter((a) => !a.lastTestedOn || now - Date.parse(a.lastTestedOn) > DAYS_90).length,
    gaps: agents.filter((a) => a.regulated && gapOf(a, now)).length,
    regulations: regs.size,
    controlsOff,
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
export interface Pick { col: ColumnKey; key: string }

/** One flow per agent per model, weighted by the metric times that model's share of the agent's calls. */
export interface Flow { agent: OverviewAgent; m: AgentModel; runsOn: string; platform: string; provider: string; model: string; w: number }

export function flowsOf(agents: readonly OverviewAgent[], metric: Metric): Flow[] {
  const out: Flow[] = [];
  for (const a of agents) for (const m of a.models) {
    const w = metric === 'agents' ? m.share : metric === 'calls' ? m.calls : m.costMicros;
    if (w > 0) out.push({ agent: a, m, runsOn: a.runsOn.value, platform: a.platform.value, provider: m.provider, model: m.model, w });
  }
  return out;
}

export const MAP_H = 440;
export const MAP_GAP = 12;
/** Each column's left edge on the 1000-wide drawing; a box is 9 wide. */
export const MAP_X = [0, 330, 661, 991] as const;
const CAP = 6;
export const OTHER = 'Other';

export interface MapNode {
  col: ColumnKey;
  ci: number;
  key: string;
  label: string;
  /** Distinct agents in the box: nothing counted twice. */
  agents: number;
  inferred: number;
  v: number;
  /** The part of v that the pick traces. */
  picked: number;
  y: number;
  h: number;
  /** Where its label sits, kept 40 apart. */
  labelY: number;
  /** "Other N": opens the folded values on click. */
  other: string[] | null;
}
export interface MapLink { d: string; width: number; provider: Provider; hi: boolean; ci: number }
export interface FlowMap { nodes: MapNode[]; links: MapLink[]; total: number }

/** A flow matches the pick when its value in that column is the picked one. */
export const flowMatches = (f: Flow, pick: Pick | null) => !pick || f[pick.col] === pick.key;
export const agentMatches = (a: OverviewAgent, pick: Pick | null) =>
  !pick || (pick.col === 'provider' ? a.models.some((m) => m.provider === pick.key)
    : pick.col === 'model' ? a.models.some((m) => m.model === pick.key)
    : a[pick.col].value === pick.key);

/** Lays the map out: top 6 per column (the rest fold into Other until opened), boxes sized by the metric, ribbons between neighbours. */
export function buildMap(flows: readonly Flow[], pick: Pick | null, open: ReadonlySet<ColumnKey>): FlowMap {
  const keep = new Map<ColumnKey, { list: string[]; other: string[] }>();
  for (const c of COLUMNS) {
    const sums = new Map<string, number>();
    for (const f of flows) sums.set(f[c.key], (sums.get(f[c.key]) ?? 0) + f.w);
    const order = (k: string) => (c.key === 'provider' ? PROVIDERS.indexOf(k as Provider) : k === NOT_TOLD ? 1e9 : -(sums.get(k) ?? 0));
    const present = [...sums.keys()].sort((x, y) => order(x) - order(y) || x.localeCompare(y));
    if (present.length <= CAP || open.has(c.key)) { keep.set(c.key, { list: present, other: [] }); continue; }
    const top = new Set([...present].sort((x, y) => (sums.get(y) ?? 0) - (sums.get(x) ?? 0)).slice(0, CAP - 1));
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
      const inferred = c.key === 'platform' ? new Set(fs.filter((f) => f.agent.platform.source === 'inferred').map((f) => f.agent.key)).size : 0;
      return { key, v: fs.reduce((t, f) => t + f.w, 0), picked: pick ? fs.filter((f) => flowMatches(f, pick)).reduce((t, f) => t + f.w, 0) : 0, agents: ids.size, inferred };
    });
    let y = (MAP_H - (info.reduce((t, i) => t + i.v, 0) * k + MAP_GAP * (list.length - 1))) / 2;
    const col: MapNode[] = [];
    for (const i of info) {
      const h = Math.max(i.v * k, 3);
      const other = i.key === OTHER ? keep.get(c.key)!.other : null;
      const n: MapNode = { col: c.key, ci, key: i.key, label: other ? `Other ${other.length}` : i.key, agents: i.agents, inferred: i.inferred, v: i.v, picked: i.picked, y, h, labelY: y + h / 2, other };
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
      links.push({ d: path(sN.y + g.o, tN.y + g.i, g.v * k), width: Math.max(g.v * k, 1), provider: g.p, hi: false, ci });
      if (pick && g.sv > 0) links.push({ d: path(sN.y + g.o, tN.y + g.i, g.sv * k), width: Math.max(g.sv * k, 1.5), provider: g.p, hi: true, ci });
    }
  }
  return { nodes, links, total };
}

// -- The table (spec §3.2.7) --

export type Quick = 'all' | 'none' | 'inferred' | 'multi' | 'high';
export type SortKey = 'name' | 'calls' | 'spend' | 'last';

export function tableRows(agents: readonly OverviewAgent[], pick: Pick | null, quick: Quick, q: string, sort: SortKey, dir: 1 | -1): OverviewAgent[] {
  const s = q.trim().toLowerCase();
  const rows = agents
    .filter((a) => agentMatches(a, pick))
    .filter((a) => quick === 'all' || (quick === 'none' ? notTold(a) : quick === 'inferred' ? a.platform.source === 'inferred' : quick === 'high' ? a.risk === 'high' : a.models.length > 1))
    .filter((a) => !s || `${a.name} ${a.fleetId} ${a.platform.value} ${a.models.map((m) => `${m.model} ${m.provider}`).join(' ')}`.toLowerCase().includes(s));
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
