// The org console's Risk and compliance tab (spec §3.4): pure functions over
// the Overview's agents, so every number is the same one the Overview strip
// shows and is unit-tested. Named, not retired agents only (`rated`): calls
// with no agent name have no register entry and can't be rated.
import type { SnapshotFleet } from '@/lib/org-snapshot';
import { gapOf, untested90, type OverviewAgent } from '@/lib/org-overview';
import { rated, testedAt } from '@/lib/org-scope';

export const LEVELS = ['high', 'medium', 'low', 'none'] as const;
export type Level = (typeof LEVELS)[number];
export const LEVEL_LABEL: Record<Level, string> = { high: 'High', medium: 'Medium', low: 'Low', none: 'Not rated' };
export const levelOf = (a: OverviewAgent): Level => a.risk ?? 'none';

export interface RiskTiles { high: number; highStale: number; notRated: number; evidencePct: number | null; gaps: number; gapsRegulated: number }

export function riskTiles(agents: readonly OverviewAgent[], now: number): RiskTiles {
  const named = rated(agents);
  const high = named.filter((a) => a.risk === 'high');
  const gaps = named.filter((a) => gapOf(a, now));
  return {
    high: high.length,
    highStale: high.filter((a) => untested90(a, now)).length,
    notRated: named.filter((a) => !a.risk).length,
    evidencePct: high.length ? Math.round((high.filter((a) => a.evidenceCount > 0).length / high.length) * 100) : null,
    gaps: gaps.length,
    gapsRegulated: gaps.filter((a) => a.regulations.length > 0).length,
  };
}

/** Agents per fleet per risk level, for the heat grid. */
export function riskGrid(agents: readonly OverviewAgent[], fleetIds: readonly string[]): Map<string, Record<Level, number>> {
  const out = new Map(fleetIds.map((f) => [f, { high: 0, medium: 0, low: 0, none: 0 } as Record<Level, number>]));
  for (const a of rated(agents)) {
    const row = out.get(a.fleetId);
    if (row) row[levelOf(a)]++;
  }
  return out;
}

export interface RegulationRow { id: string; name: string; agents: number; fleets: string[]; gaps: number }

/** Each regulation that applies to at least one agent: its agents, fleets and gaps. Named by the packs that list it. */
export function regulationRows(agents: readonly OverviewAgent[], fleets: readonly SnapshotFleet[], now: number): RegulationRow[] {
  const names = new Map<string, string>();
  for (const f of fleets) if (f.exists) for (const p of f.packs) for (const r of p.regulations) if (!names.has(r.id)) names.set(r.id, r.name);
  const rows = new Map<string, RegulationRow>();
  for (const a of rated(agents)) {
    for (const id of a.regulations) {
      const row = rows.get(id) ?? { id, name: names.get(id) ?? id, agents: 0, fleets: [], gaps: 0 };
      row.agents++;
      if (!row.fleets.includes(a.fleetId)) row.fleets.push(a.fleetId);
      if (gapOf(a, now)) row.gaps++;
      rows.set(id, row);
    }
  }
  return [...rows.values()].sort((x, y) => y.gaps - x.gaps || y.agents - x.agents || x.name.localeCompare(y.name));
}

export type RiskShow = 'gaps' | 'high' | 'all';
export const RISK_SHOW: Array<[RiskShow, string]> = [['gaps', 'With a gap'], ['high', 'High risk'], ['all', 'All']];
export const pickShow = (raw: string | null | undefined): RiskShow => (raw === 'high' || raw === 'all' ? raw : 'gaps');

export type RiskPick = { kind: 'cell'; fleetId: string; level: Level } | { kind: 'level'; level: Level } | { kind: 'regulation'; id: string } | null;

const ORDER: Record<Level, number> = { high: 0, medium: 1, none: 2, low: 3 };

/** The agent list: the pick (a grid cell or a regulation), then the filter; riskiest and longest untested first. */
export function riskList(agents: readonly OverviewAgent[], pick: RiskPick, show: RiskShow, now: number): OverviewAgent[] {
  let list = rated(agents);
  if (pick?.kind === 'cell') list = list.filter((a) => a.fleetId === pick.fleetId && levelOf(a) === pick.level);
  if (pick?.kind === 'level') list = list.filter((a) => levelOf(a) === pick.level);
  if (pick?.kind === 'regulation') list = list.filter((a) => a.regulations.includes(pick.id));
  if (show === 'gaps') list = list.filter((a) => gapOf(a, now));
  if (show === 'high') list = list.filter((a) => a.risk === 'high');
  const tested = (a: OverviewAgent) => testedAt(a.lastTestedOn) ?? -Infinity;
  return [...list].sort((x, y) => ORDER[levelOf(x)] - ORDER[levelOf(y)] || tested(x) - tested(y) || x.name.localeCompare(y.name));
}

/**
 * "Never", "Today", "1 day ago", "12 days ago". A date that doesn't parse reads
 * "Never", as the gap it is. A date ahead of now (entered early, or a clock
 * behind the browser's) reads "Today": it isn't old.
 */
export function testedText(on: string | null, now: number): string {
  const at = testedAt(on);
  if (at === null) return 'Never';
  const d = Math.floor((now - at) / 86_400_000);
  return d <= 0 ? 'Today' : d === 1 ? '1 day ago' : `${d} days ago`;
}
