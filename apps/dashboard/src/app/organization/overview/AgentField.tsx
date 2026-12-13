'use client';

import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { chartColor, SegmentedControl } from '@whiteroom/ui';
import { fmtCost } from '@/lib/format';
import { RISK_LABEL } from '@/lib/agent-register';
import {
  agentMatches, GROUP_BY_LABEL, lastCallText, mainProvider, NO_CALLS, PROVIDER_TOKEN, PROVIDERS, riskGroupOf,
  RISK_GROUP_LABEL, samePick, searchText, type GroupBy, type OverviewAgent, type Pick, type RiskGroup,
} from '@/lib/org-overview';
import { activityOf, fieldLayout, groupsOf, type Activity } from '@/lib/org-field';
import { newAgents, type Pulse } from '@/lib/org-live';
import { useOrgLive } from './useOrgLive';

const NONE: readonly string[] = [];
const EVERY = () => true;
/** A ping: an outline that grows and fades. Outline, not box-shadow, so the high-risk ring and glow stay on. */
const PING = (c: string): Keyframe[] => [
  { outline: `3px solid color-mix(in srgb, ${c} 90%, transparent)`, outlineOffset: '0px', filter: 'brightness(1.35)' },
  { outline: `3px solid color-mix(in srgb, ${c} 0%, transparent)`, outlineOffset: '9px', filter: 'none' },
];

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
export const AgentField = memo(function AgentField({ agents, groupBy, onGroupBy, colour, onColour, q, onSearch, pick, onPick, agentKey, onAgent, onShowTable, now, fleetOrder, nameOf, windowLabel, live = false, inView = EVERY, capped = NONE }: {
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
  /** F2: poll the live feed, pulse squares and colour Activity by the last 5 minutes. */
  live?: boolean;
  /** The fleets the field shows (one picked, those the snapshot could read): only their calls count live. */
  inView?: (fleetId: string) => boolean;
  /** Fleets the snapshot cut at 500 agents: their other busy agents aren't new. */
  capped?: readonly string[];
}) {
  const box = useRef<HTMLDivElement>(null);
  // Nothing drawn until the field is measured, so squares don't slide into place on load.
  const [width, setWidth] = useState<number | null>(null);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    setWidth(el.clientWidth);
    const ro = new ResizeObserver(([e]) => setWidth(Math.floor(e.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const groups = useMemo(() => groupsOf(agents, groupBy, now, fleetOrder, nameOf), [agents, groupBy, now, fleetOrder, nameOf]);
  const layout = useMemo(() => (width === null ? { groups: [], height: 0, tile: 30, gap: 8 } : fieldLayout(groups, width)), [groups, width]);
  // Per agent, once per data change: not per render (2,000 squares re-render on every keystroke).
  const info = useMemo(() => new Map(agents.map((a) => {
    const risk = riskGroupOf(a, now);
    const p = mainProvider(a);
    return [a.key, {
      a, risk, hay: searchText(a),
      label: `${a.name}, ${nameOf(a.fleetId)}, ${a.agentId === null ? 'unnamed calls' : a.retired ? 'retired' : a.risk ? `${RISK_LABEL[a.risk].toLowerCase()} risk` : 'not rated'}${risk === 'gap' ? ', compliance gap' : ''}, ${p ?? 'no calls'}, last call ${lastCallText(a.lastCallHour, now)}`,
    }] as const;
  })), [agents, now, nameOf]);
  // Live (F2): pulses go straight to the square's element, so they re-render nothing.
  // Web Animations, not a class: no forced layout, and a re-render can't cut it short. data-ping says which played last.
  const onPulse = useCallback((p: Pulse) => {
    const el = refs.current.get(p.key);
    if (!el) return;
    el.dataset.ping = p.blocked ? 'blocked' : 'call';
    el.animate?.(PING(p.blocked ? 'var(--bad)' : 'var(--brand)'), { duration: p.blocked ? 1200 : 900, easing: 'ease-out' });
  }, []);
  const feed = useOrgLive(live, inView, onPulse);
  // Activity by the feed once it has answered (each reply is the clock its bands fall by); until then, by the hour.
  const fed = feed.state === 'live' || feed.state === 'paused';
  const acts = useMemo(() => new Map(agents.map((a) => [a.key, activityOf(a.lastCallHour, now, fed ? { lastSeen: feed.lastSeen.get(a.key), nowMs: feed.at } : undefined)])), [agents, now, fed, feed.lastSeen, feed.at]);
  const fresh = useMemo(() => {
    const cut = new Set(capped);
    return newAgents(feed.lastSeen, new Set(agents.map((a) => a.key)), (f) => inView(f) && !cut.has(f));
  }, [feed.lastSeen, agents, capped, inView]);
  const router = useRouter();

  const [stop, setStop] = useState<Record<string, string>>({});
  const placed = useMemo(() => layout.groups
    .flatMap((g, gi) => {
      const stopKey = stop[g.key] && g.tiles.some((t) => t.key === stop[g.key]) ? stop[g.key] : g.tiles[0]?.key;
      return g.tiles.map((t, i) => ({ t, g, gi, i, stopKey }));
    })
    .sort((x, y) => (x.t.key < y.t.key ? -1 : x.t.key > y.t.key ? 1 : 0)), [layout, stop]);
  const s = q.trim().toLowerCase();
  const dimming = Boolean(s) || pick !== null;
  const groupPick = (key: string): Pick => (groupBy === 'fleet' ? { col: 'fleet', key } : { col: 'group', by: groupBy, key });
  const isPicked = (key: string) => samePick(pick, groupPick(key));

  // Roving focus: one tab stop per group, arrow keys within it.
  const refs = useRef(new Map<string, HTMLButtonElement>());
  const labels = useRef(new Map<string, HTMLButtonElement>());
  const mores = useRef(new Map<string, HTMLButtonElement>());
  // Tab order on screen, not in the DOM (squares sit in a fixed order so they can slide): each group's label, its squares' one stop, then its "+N more".
  const stops = () => layout.groups.flatMap((g) => {
    const k = stop[g.key] && g.tiles.some((t) => t.key === stop[g.key]) ? stop[g.key] : g.tiles[0]?.key;
    return [labels.current.get(g.key), k ? refs.current.get(k) : undefined, mores.current.get(g.key)];
  }).filter((x): x is HTMLButtonElement => !!x);
  const tab = (e: React.KeyboardEvent) => {
    if (e.key !== 'Tab') return false;
    const list = stops();
    const at = list.indexOf(e.currentTarget as HTMLButtonElement);
    const to = at + (e.shiftKey ? -1 : 1);
    if (at < 0) return false;
    e.preventDefault();
    if (to >= 0 && to < list.length) { list[to].focus(); return true; }
    // Out of the field: the next or previous tab stop on the page.
    const all = [...document.querySelectorAll<HTMLElement>('a[href], button:not([disabled]), input:not([disabled]), select, textarea, [tabindex]')]
      .filter((el) => el.tabIndex >= 0 && !box.current?.contains(el) && el.offsetParent !== null);
    const after = (el: HTMLElement) => !!(box.current!.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING);
    (e.shiftKey ? all.filter((el) => !after(el)).at(-1) : all.find(after))?.focus();
    return true;
  };
  const move = (e: React.KeyboardEvent, gi: number, i: number) => {
    if (tab(e)) return;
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
  const shown = useRef(groupBy);
  useEffect(() => {
    if (shown.current === groupBy) return;
    shown.current = groupBy;
    setSaid(`Grouped by ${GROUP_BY_LABEL[groupBy].toLowerCase()}: ${groups.length} ${groups.length === 1 ? 'group' : 'groups'}`);
  }, [groupBy, groups.length]);

  const W = Math.max(width ?? 1, 1), H = Math.max(layout.height, 1);
  const legend = colour === 'risk'
    ? (['high', 'gap', 'unrated', 'ok', 'out'] as RiskGroup[]).map((r) => ({ label: RISK_GROUP_LABEL[r], fill: RISK_FILL[r], kind: r === 'out' ? 'hatch' : 'fill' }))
    : colour === 'activity'
      ? (['now', 'today', 'older', 'none'] as Activity[]).map((x) => ({ label: x === 'now' && fed ? 'Called in the last 5 minutes' : ACTIVITY_LABEL[x], fill: ACTIVITY_FILL[x], kind: x === 'none' ? 'outline' : 'fill' }))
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
        {fed && (
          <span className="wr-org-live">
            {feed.state === 'live'
              ? <><span aria-hidden className="wr-org-live__dot" />Live · {feed.lastMinute} {feed.lastMinute === 1 ? 'call' : 'calls'} in the last minute</>
              : 'Live paused · reconnecting'}
          </span>
        )}
      </div>
      {/* Announced when the state changes, not on every new count. */}
      <div role="status" className="wr-sr-only">{feed.state === 'live' ? 'Live activity on' : feed.state === 'paused' ? 'Live activity paused, reconnecting' : ''}</div>
      {fresh > 0 && (
        <p className="wr-org-live__new">
          New agents since you opened this: {fresh} · <button type="button" className="wr-link" onClick={() => router.refresh()} style={{ background: 'none', border: 0, padding: 0, color: 'var(--brand)', fontWeight: 600, font: 'inherit', cursor: 'pointer' }}>Refresh</button>
        </p>
      )}

      <div ref={box} className="wr-org-field__draw" role="group" aria-label={`Agents, grouped by ${GROUP_BY_LABEL[groupBy].toLowerCase()}`} style={{ height: layout.height }}>
        {agents.length === 0 && (
          <p style={{ margin: 0, color: 'var(--tx2)' }}>No agent has called in the {windowLabel}. Agents show here after their first call through WhiteRoom.</p>
        )}
        {/* Labels by group; squares in one flat list keyed by agent, so a square keeps its element and slides when it changes group. */}
        {layout.groups.map((g, gi) => (
          <button key={`${groupBy}|${g.key}`} ref={(el) => { if (el) labels.current.set(g.key, el); else labels.current.delete(g.key); }}
            type="button" className="wr-org-field__label" aria-pressed={isPicked(g.key)} onClick={() => onPick(groupPick(g.key))} onKeyDown={tab}
            style={{ transform: `translate(${g.x}px, ${g.y}px)`, width: g.w }}>
            <span className={groupBy === 'fleet' ? 'wr-org-mono' : undefined} style={{ fontWeight: 600, color: 'var(--tx)', maxWidth: '100%', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{g.label}</span>
            <span style={{ color: 'var(--tx3)' }}>{groups[gi].agents.length} {groups[gi].agents.length === 1 ? 'agent' : 'agents'} · {fmtCost(groups[gi].costMicros)}</span>
          </button>
        ))}
        {/* In a fixed order (by agent): React moving a node would cancel its slide. */}
        {placed.map(({ t, g, gi, i, stopKey }) => {
            const { a, risk, hay, label } = info.get(t.key)!;
            const act = acts.get(t.key)!;
            const lk = looks(a, colour, risk, act);
            const lit = (!s || hay.includes(s)) && agentMatches(a, pick, now);
            const cls = ['wr-org-tile', lk.outline && 'is-outline', a.agentId === null && 'is-unnamed', risk === 'high' && 'is-high', risk === 'gap' && 'is-gap', colour === 'activity' && act === 'now' && 'is-glow', dimming && !lit && 'is-dim'].filter(Boolean).join(' ');
            return (
              <button
                key={t.key}
                ref={(el) => { if (el) refs.current.set(t.key, el); else refs.current.delete(t.key); }}
                type="button"
                className={cls}
                tabIndex={t.key === stopKey ? 0 : -1}
                aria-pressed={agentKey === t.key}
                aria-label={label}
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
          <button key={`more|${groupBy}|${g.key}`} ref={(el) => { if (el) mores.current.set(g.key, el); else mores.current.delete(g.key); }} type="button" className="wr-org-tile is-more" onClick={() => { if (!isPicked(g.key)) onPick(groupPick(g.key)); onShowTable(); }} onKeyDown={tab}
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
});
