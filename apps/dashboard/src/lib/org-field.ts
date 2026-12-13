// The Overview's agent field (agent field spec §3.2): one square per agent,
// grouped and laid out here as pure functions so every placement is tested.
import { LIVE_NOW_MS } from '@/lib/org-live';
import {
  groupKeyOf, NO_CALLS, NOT_TOLD, PROVIDERS, RISK_GROUP_LABEL, RISK_GROUPS,
  type GroupBy, type OverviewAgent, type Provider, type RiskGroup,
} from '@/lib/org-overview';

export interface FieldGroup {
  key: string;
  label: string;
  /** Spend first, then name: the busiest at the top left. */
  agents: OverviewAgent[];
  costMicros: number;
}

/**
 * The groups under a grouping, each agent in exactly one, empty groups left
 * out. Fleets keep the org's order (`fleetOrder`); runs-on values go by size
 * with Not told yet last; providers in the usual order with No calls last;
 * risk in its fixed order.
 */
export function groupsOf(agents: readonly OverviewAgent[], by: GroupBy, now: number, fleetOrder: readonly string[] = [], nameOf: (fleetId: string) => string = (f) => f): FieldGroup[] {
  const map = new Map<string, OverviewAgent[]>();
  for (const a of agents) {
    const k = groupKeyOf(a, by, now);
    (map.get(k) ?? map.set(k, []).get(k)!).push(a);
  }
  const rank = (k: string): number => {
    if (by === 'fleet') { const i = fleetOrder.indexOf(k); return i < 0 ? 1e6 : i; }
    if (by === 'provider') return k === NO_CALLS ? 1e6 : PROVIDERS.indexOf(k as Provider);
    if (by === 'risk') return RISK_GROUPS.indexOf(k as RiskGroup);
    return k === NOT_TOLD ? 1e6 : -(map.get(k)?.length ?? 0);
  };
  return [...map.entries()]
    .sort(([x], [y]) => rank(x) - rank(y) || x.localeCompare(y))
    .map(([key, list]) => ({
      key,
      label: by === 'risk' ? RISK_GROUP_LABEL[key as RiskGroup] : by === 'fleet' ? nameOf(key) : key,
      agents: [...list].sort((x, y) => y.costMicros - x.costMicros || x.name.localeCompare(y.name) || x.key.localeCompare(y.key)),
      costMicros: list.reduce((t, a) => t + a.costMicros, 0),
    }));
}

/**
 * How recently it called, from the hour bucket its last call fell in (UTC
 * hours, as the engine keeps them): this hour or the last, within a day,
 * longer ago, or no calls in the window.
 */
export type Activity = 'now' | 'today' | 'older' | 'none';
const HOUR = 3_600_000;
export function activityOf(lastCallHour: string | null, now: number, live?: { lastSeen: number | undefined; nowMs: number }): Activity {
  const t = lastCallHour ? Date.parse(lastCallHour) : NaN;
  // Live (F2): the top band is a call in the last 5 minutes, from the feed; the hourly data can't tell that.
  if (live) {
    if (live.lastSeen !== undefined && live.nowMs - live.lastSeen <= LIVE_NOW_MS) return 'now';
    if (Number.isNaN(t)) return live.lastSeen !== undefined ? 'today' : 'none';
    return now - t <= 24 * HOUR ? 'today' : 'older';
  }
  if (Number.isNaN(t)) return 'none';
  if (Math.floor(now / HOUR) - Math.floor(t / HOUR) <= 1) return 'now';
  return now - t <= 24 * HOUR ? 'today' : 'older';
}

/** Square size and gap by how many agents are in view and the field's width (small on a phone); past BIG each group shows its first CAP_PER_GROUP. */
export const SMALL = 600, BIG = 1500, CAP_PER_GROUP = 120, NARROW = 660;
export function tileSize(n: number, width = Infinity): { tile: number; gap: number } {
  return n <= SMALL && width >= NARROW ? { tile: 30, gap: 8 } : { tile: 18, gap: 4 };
}

export interface Placed { key: string; x: number; y: number }
export interface PlacedGroup {
  key: string;
  label: string;
  x: number;
  y: number;
  w: number;
  /** Columns of squares, for arrow keys. */
  cols: number;
  tiles: Placed[];
  /** Squares not drawn (past CAP_PER_GROUP): shown as one "+N more" square at `more`. */
  hidden: number;
  more: { x: number; y: number } | null;
}
export interface FieldLayout { groups: PlacedGroup[]; height: number; tile: number; gap: number }

/** Height of a group's label block above its squares. */
export const HEAD = 46;
const GUTTER_X = 32, GUTTER_Y = 26, MIN_W = 150;

/**
 * Lays the groups out left to right, wrapping to the width. A group's squares
 * fill a block about twice as wide as tall, never wider than the field.
 */
export function fieldLayout(groups: readonly FieldGroup[], width: number): FieldLayout {
  const total = groups.reduce((t, g) => t + g.agents.length, 0);
  const { tile, gap } = tileSize(total, width);
  const step = tile + gap;
  const capped = total > BIG;
  const maxCols = Math.max(1, Math.floor((Math.max(width, step) + gap) / step));
  const out: PlacedGroup[] = [];
  let x = 0, y = 0, rowH = 0;
  for (const g of groups) {
    const drawn = capped ? Math.min(g.agents.length, CAP_PER_GROUP) : g.agents.length;
    const hidden = g.agents.length - drawn;
    const cells = drawn + (hidden > 0 ? 1 : 0);
    const cols = Math.max(1, Math.min(maxCols, Math.max(4, Math.ceil(Math.sqrt(cells * 2)))));
    const rows = Math.ceil(cells / cols);
    const w = Math.max(MIN_W, cols * step - gap);
    const h = HEAD + rows * step - gap;
    if (x > 0 && x + w > width) { x = 0; y += rowH + GUTTER_Y; rowH = 0; }
    const at = (i: number) => ({ x: x + (i % cols) * step, y: y + HEAD + Math.floor(i / cols) * step });
    out.push({
      key: g.key, label: g.label, x, y, w, cols,
      tiles: g.agents.slice(0, drawn).map((a, i) => ({ key: a.key, ...at(i) })),
      hidden,
      more: hidden > 0 ? at(drawn) : null,
    });
    x += w + GUTTER_X;
    rowH = Math.max(rowH, h);
  }
  return { groups: out, height: groups.length ? y + rowH : 0, tile, gap };
}
