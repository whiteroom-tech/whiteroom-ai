'use client';

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { chartColor, SegmentedControl } from '@whiteroom/ui';
import { fmtCost } from '@/lib/format';
import { RISK_LABEL } from '@/lib/agent-register';
import {
  agentMatches, agentSearch, GROUP_BY_LABEL, lastCallText, mainProvider, NO_CALLS, PROVIDER_TOKEN, PROVIDERS, riskGroupOf,
  RISK_GROUP_LABEL, type GroupBy, type OverviewAgent, type Pick, type RiskGroup,
} from '@/lib/org-overview';
import { activityOf, fieldLayout, groupsOf, type Activity } from '@/lib/org-field';

export type ColourBy = 'risk' | 'provider' | 'activity';

const RISK_FILL: Record<RiskGroup, string> = {
  high: 'var(--bad)',
  gap: 'var(--warn)',
  unrated: 'color-mix(in srgb, var(--tx3) 45%, var(--card))',
  ok: 'color-mix(in srgb, var(--brand) 55%, var(--card))',
  out: 'var(--tx3)',
};
const ACTIVITY_FILL: Record<Activity, string> = {
  now: 'var(--brand)',
  today: 'color-mix(in srgb, var(--brand) 50%, var(--card))',
  older: 'color-mix(in srgb, var(--brand) 20%, var(--card))',
  none: 'var(--tx3)',
};
const ACTIVITY_LABEL: Record<Activity, string> = { now: 'Called this hour or last', today: 'Within a day', older: 'Longer ago', none: 'No calls in the window' };

/** A square's look: its fill, whether it's drawn as an outline, and its second provider. */
function looks(a: OverviewAgent, colour: ColourBy, risk: RiskGroup, act: Activity): { fill: string; outline: boolean; second: string | null } {
  if (colour === 'risk') return { fill: RISK_FILL[risk], outline: risk === 'out' && a.agentId !== null, second: null };
  if (colour === 'activity') return { fill: ACTIVITY_FILL[act], outline: act === 'none' || a.retired, second: null };
  const p = mainProvider(a);
  const other = a.models.find((m) => m.provider !== p)?.provider;
  return { fill: p ? chartColor(PROVIDER_TOKEN[p]) : 'var(--tx3)', outline: !p || a.retired, second: other ? chartColor(PROVIDER_TOKEN[other]) : null };
}

/**
 * The agent field (agent field spec §3.2): every agent in view as one square,
 * grouped and coloured by the viewer's choice. Squares slide to their new
 * group when the grouping changes; picking dims the rest and never hides it.
 */
export function AgentField({ agents, groupBy, onGroupBy, colour, onColour, q, onSearch, pick, onPick, agentKey, onAgent, onShowTable, now, fleetOrder, nameOf, windowLabel }: {
  agents: OverviewAgent[];
  groupBy: GroupBy;
  onGroupBy: (g: GroupBy) => void;
  colour: ColourBy;
  onColour: (c: ColourBy) => void;
  q: string;
  onSearch: (q: string) => void;
  pick: Pick | null;
  onPick: (p: Pick) => void;
  agentKey: string | null;
  onAgent: (key: string) => void;
  onShowTable: () => void;
  now: number;
  fleetOrder: readonly string[];
  nameOf: (fleetId: string) => string;
  windowLabel: string;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(900);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    setWidth(el.clientWidth);
    const ro = new ResizeObserver(([e]) => setWidth(Math.floor(e.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const groups = useMemo(() => groupsOf(agents, groupBy, now, fleetOrder, nameOf), [agents, groupBy, now, fleetOrder, nameOf]);
  const layout = useMemo(() => fieldLayout(groups, width), [groups, width]);
  const byKey = useMemo(() => new Map(agents.map((a) => [a.key, a])), [agents]);
  const [stop, setStop] = useState<Record<string, string>>({});
  const placed = useMemo(() => layout.groups
    .flatMap((g, gi) => {
      const stopKey = stop[g.key] && g.tiles.some((t) => t.key === stop[g.key]) ? stop[g.key] : g.tiles[0]?.key;
      return g.tiles.map((t, i) => ({ t, g, gi, i, stopKey }));
    })
    .sort((x, y) => (x.t.key < y.t.key ? -1 : x.t.key > y.t.key ? 1 : 0)), [layout, stop]);
  const lit = (a: OverviewAgent) => agentSearch(a, q) && agentMatches(a, pick, now);
  const dimming = Boolean(q.trim()) || pick !== null;
  const groupPick = (key: string): Pick => (groupBy === 'fleet' ? { col: 'fleet', key } : { col: 'group', by: groupBy, key });
  const isPicked = (key: string) => !!pick && (groupBy === 'fleet' ? pick.col === 'fleet' : pick.col === 'group' && pick.by === groupBy) && pick.key === key;

  // Roving focus: one tab stop per group, arrow keys within it.
  const refs = useRef(new Map<string, HTMLButtonElement>());
  const move = (e: React.KeyboardEvent, gi: number, i: number) => {
    const g = layout.groups[gi];
    const n = g.tiles.length;
    const to = e.key === 'ArrowRight' ? i + 1 : e.key === 'ArrowLeft' ? i - 1 : e.key === 'ArrowDown' ? i + g.cols : e.key === 'ArrowUp' ? i - g.cols : e.key === 'Home' ? 0 : e.key === 'End' ? n - 1 : null;
    if (to === null) return;
    e.preventDefault();
    const k = g.tiles[Math.max(0, Math.min(n - 1, to))].key;
    setStop((s) => ({ ...s, [g.key]: k }));
    refs.current.get(k)?.focus();
  };

  // Said once per regroup, for screen readers.
  const [said, setSaid] = useState('');
  const first = useRef(true);
  useEffect(() => {
    if (first.current) { first.current = false; return; }
    setSaid(`Grouped by ${GROUP_BY_LABEL[groupBy].toLowerCase()}: ${groups.length} ${groups.length === 1 ? 'group' : 'groups'}`);
  }, [groupBy]); // eslint-disable-line react-hooks/exhaustive-deps -- only a regroup is announced

  const W = Math.max(width, 1), H = Math.max(layout.height, 1);
  const legend = colour === 'risk'
    ? (['high', 'gap', 'unrated', 'ok', 'out'] as RiskGroup[]).map((r) => ({ label: RISK_GROUP_LABEL[r], fill: RISK_FILL[r], kind: r === 'out' ? 'hatch' : 'fill' }))
    : colour === 'activity'
      ? (['now', 'today', 'older', 'none'] as Activity[]).map((x) => ({ label: ACTIVITY_LABEL[x], fill: ACTIVITY_FILL[x], kind: x === 'none' ? 'outline' : 'fill' }))
      : [...PROVIDERS.filter((p) => agents.some((a) => mainProvider(a) === p)).map((p) => ({ label: p, fill: chartColor(PROVIDER_TOKEN[p]), kind: 'fill' })),
         ...(agents.some((a) => !mainProvider(a)) ? [{ label: NO_CALLS, fill: 'var(--tx3)', kind: 'outline' }] : [])];

  return (
    <div className="wr-org-field">
      <div className="wr-org-field__bar">
        <SegmentedControl<GroupBy> label="Group by" size={34} value={groupBy} onChange={onGroupBy}
          options={(Object.keys(GROUP_BY_LABEL) as GroupBy[]).map((g) => ({ value: g, label: GROUP_BY_LABEL[g] }))} />
        <SegmentedControl<ColourBy> label="Colour by" size={34} value={colour} onChange={onColour}
          options={[{ value: 'risk', label: 'Risk' }, { value: 'provider', label: 'Model provider' }, { value: 'activity', label: 'Activity' }]} />
        <input type="search" className="wr-input" aria-label="Find an agent or model" placeholder="Find an agent or model" value={q} onChange={(e) => onSearch(e.target.value)} style={{ width: 210 }} />
      </div>

      <div ref={box} className="wr-org-field__draw" role="group" aria-label={`Agents, grouped by ${GROUP_BY_LABEL[groupBy].toLowerCase()}`} style={{ height: layout.height }}>
        {agents.length === 0 && (
          <p style={{ margin: 0, color: 'var(--tx2)' }}>No agent has called in the {windowLabel}. Agents show here after their first call through WhiteRoom.</p>
        )}
        {/* Labels by group; squares in one flat list keyed by agent, so a square keeps its element and slides when it changes group. */}
        {layout.groups.map((g, gi) => (
          <button key={`${groupBy}|${g.key}`} type="button" className="wr-org-field__label" aria-pressed={isPicked(g.key)} onClick={() => onPick(groupPick(g.key))}
            style={{ transform: `translate(${g.x}px, ${g.y}px)`, width: g.w }}>
            <span className={groupBy === 'fleet' ? 'wr-org-mono' : undefined} style={{ fontWeight: 600, color: 'var(--tx)', maxWidth: '100%', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{g.label}</span>
            <span style={{ color: 'var(--tx3)' }}>{groups[gi].agents.length} {groups[gi].agents.length === 1 ? 'agent' : 'agents'} · {fmtCost(groups[gi].costMicros)}</span>
          </button>
        ))}
        {/* In a fixed order (by agent): React moving a node would cancel its slide. */}
        {placed.map(({ t, g, gi, i, stopKey }) => {
            const a = byKey.get(t.key)!;
            const risk = riskGroupOf(a, now);
            const act = activityOf(a.lastCallHour, now);
            const lk = looks(a, colour, risk, act);
            const cls = ['wr-org-tile', lk.outline && 'is-outline', a.agentId === null && 'is-unnamed', risk === 'high' && 'is-high', risk === 'gap' && 'is-gap', colour === 'activity' && act === 'now' && 'is-glow', dimming && !lit(a) && 'is-dim'].filter(Boolean).join(' ');
            const p = mainProvider(a);
            return (
              <button
                key={t.key}
                ref={(el) => { if (el) refs.current.set(t.key, el); else refs.current.delete(t.key); }}
                type="button"
                className={cls}
                tabIndex={t.key === stopKey ? 0 : -1}
                aria-pressed={agentKey === t.key}
                aria-label={`${a.name}, ${a.fleetId}, ${a.agentId === null ? 'unnamed calls' : a.retired ? 'retired' : a.risk ? `${RISK_LABEL[a.risk].toLowerCase()} risk` : 'not rated'}${risk === 'gap' ? ', compliance gap' : ''}, ${p ?? 'no calls'}, last call ${lastCallText(a.lastCallHour, now)}`}
                title={a.name}
                onClick={() => { setStop((s) => ({ ...s, [g.key]: t.key })); onAgent(t.key); }}
                onKeyDown={(e) => move(e, gi, i)}
                style={{
                  '--fill': lk.fill, '--c2': lk.second ?? 'transparent', '--t': `${layout.tile}px`,
                  '--d': `${Math.round(((t.x + t.y) / (W + H)) * 300)}ms`,
                  transform: `translate(${t.x}px, ${t.y}px)`,
                } as React.CSSProperties}
              />
            );
        })}
        {layout.groups.filter((g) => g.more).map((g) => (
          <button key={`more|${groupBy}|${g.key}`} type="button" className="wr-org-tile is-more" onClick={() => { onPick(groupPick(g.key)); onShowTable(); }}
            aria-label={`${g.hidden} more in ${g.label}, show in table`}
            style={{ '--t': `${layout.tile}px`, transform: `translate(${g.more!.x}px, ${g.more!.y}px)` } as React.CSSProperties}>
            +{g.hidden}
          </button>
        ))}
      </div>
      <div aria-live="polite" className="wr-sr-only">{said}</div>

      <div className="wr-org-field__legend">
        {legend.map((l) => (
          <span key={l.label} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <span aria-hidden className={`wr-org-swatch is-${l.kind}`} style={{ '--fill': l.fill } as React.CSSProperties} />{l.label}
          </span>
        ))}
        <span style={{ color: 'var(--tx3)' }}>Ring: high risk · Cut corner: compliance gap{colour === 'provider' ? ' · Corner colour: a second provider' : ''}</span>
      </div>
    </div>
  );
}

