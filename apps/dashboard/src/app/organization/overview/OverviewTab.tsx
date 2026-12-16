'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Panel, SegmentedControl, StatCard } from '@whiteroom/ui';
import { Disclosure } from '@/components/agent/Disclosure';
import { fmtCost, fmtTokens } from '@/lib/format';
import { tabHref } from '@/lib/org-console';
import type { OrgWindow } from '@/lib/org-window';
import type { OrgAuditEntry, OrgFleetRow } from '@/lib/organizations';
import {
  barsOf, buildMap, flowsOf, NO_CALLS, isColumnPick, riskStrip, RISK_GROUP_LABEL, samePick, tableRows, tiles,
  type ColumnKey, type RiskGroup, type GroupBy, type Metric, type Pick, type Quick, type SortKey,
} from '@/lib/org-overview';
import { AlertTile, FleetChips, openInFleet, ScopeBanners, useOrgClock, useOrgScope, WINDOW_LABEL, type OrgTabData } from '../shared';
import { FlowMapView } from './FlowMapView';
import { DetailPanel } from './DetailPanel';
import { AgentsTable } from './AgentsTable';
import { FleetsView, ProvidersView } from './CardViews';
import { ActivityRow } from './ActivityRow';
import { AgentField, type ColourBy } from './AgentField';
import { BreakdownBars } from './BreakdownBars';

type View = 'map' | 'fleets' | 'providers';
const VIEW_TEXT: Record<View, [string, string]> = {
  map: ['Where they run, and which models they call', 'Pick a box to trace it. Strand colour is the model provider.'],
  fleets: ['By fleet', 'Bar colour is the model provider. Pick a fleet to see it on the map.'],
  providers: ['By model provider', 'Pick a provider to trace it on the map.'],
};

/** The org console's Overview (spec §3.2), from the snapshot the page read for this request. */
export function OverviewTab({ data, agent: agentParam = null, orgFleets, members, audit, windowDays, viewerId, consoleMode, activeFleet, v2 = false }: {
  data: OrgTabData;
  /** `?agent=`: an agent id in the `?fleet=` fleet to open in the side panel. */
  agent?: string | null;
  orgFleets: OrgFleetRow[];
  members: number;
  audit: OrgAuditEntry[];
  windowDays: OrgWindow;
  viewerId: string;
  consoleMode: boolean;
  /** The fleet open in this browser (useOpenFleet): undefined until known. */
  activeFleet: string | null | undefined;
  /** WR_ORG_OVERVIEW_V2 (agent field spec): the agent field, breakdown bars and grouped table in place of the map. */
  v2?: boolean;
}) {
  const router = useRouter();
  const { now, local } = useOrgClock(data.asOf);
  const { down, fleetIds, meta, nameOf, label, capped, all } = useOrgScope(data, orgFleets);
  const [metric, setMetric] = useState<Metric>('agents');
  const [view, setView] = useState<View>('map');
  const [fleet, setFleet] = useState<string | null>(data.fleet);
  const [pick, setPick] = useState<Pick | null>(null);
  const [groupBy, setGroupBy] = useState<GroupBy>('fleet');
  const [colour, setColour] = useState<ColourBy>('risk');
  const [openCols, setOpen] = useState<Set<ColumnKey>>(new Set());
  const [agentKey, setAgentKey] = useState<string | null>(() => (agentParam ? all.find((a) => a.fleetId === data.fleet && a.agentId === agentParam)?.key ?? null : null));
  const [quick, setQuick] = useState<Quick>('all');
  const [q, setQ] = useState('');
  const [sort, setSort] = useState<SortKey>('spend');
  const [dir, setDir] = useState<1 | -1>(-1);
  const [page, setPage] = useState(0);
  // The collapsed view: Breakdown and the agent table are closed rows. The table opens on ?agent=, "Show these agents",
  // a pick (a group, bar or box) and the field's way to the table.
  const [breakdownOpen, setBreakdownOpen] = useState(false);
  const [tableOpen, setTableOpen] = useState(!!agentParam);
  useEffect(() => { if (pick) setTableOpen(true); }, [pick]);
  // Each way to the table bumps this: it scrolls once the table's row is open (after the render that opens it).
  const [toTableTick, setToTableTick] = useState(0);
  useEffect(() => { if (toTableTick) document.getElementById('org-agents')?.scrollIntoView({ behavior: 'smooth' }); }, [toTableTick]);
  const scrollToTable = () => setToTableTick((n) => n + 1);
  const scoped = useMemo(() => (fleet ? all.filter((a) => a.fleetId === fleet) : all), [all, fleet]);
  const counts = useMemo(() => {
    const c = new Map<string, number>();
    for (const a of all) c.set(a.fleetId, (c.get(a.fleetId) ?? 0) + 1);
    return c;
  }, [all]);
  const flows = useMemo(() => flowsOf(scoped, metric), [scoped, metric]);
  const mapPick = isColumnPick(pick) ? pick : null;
  const map = useMemo(() => buildMap(flows, mapPick, openCols), [flows, mapPick, openCols]);
  // The table groups as the field does, unless set to No grouping; grouped from the start with 2 or more fleets.
  const [tableGrouped, setTableGrouped] = useState(() => !data.fleet && fleetIds.length >= 2);
  const t = tiles(scoped);
  const strip = riskStrip(scoped, fleet ? data.fleets.filter((f) => f.fleetId === fleet) : data.fleets, now);
  const rows = tableRows(scoped, pick, quick, q, sort, dir, now);
  const agent = agentKey ? all.find((a) => a.key === agentKey) ?? null : null;
  const counted = fleetIds.filter((id) => !down.has(id)).length;
  const controls = new Map(data.fleets.flatMap((f) => (f.exists ? [[f.fleetId, f.controls] as const] : [])));
  const winLabel = WINDOW_LABEL[windowDays];
  const asOf = data.asOf && local ? new Date(data.asOf).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }) : null;
  const reset = () => { setPick(null); setAgentKey(null); setPage(0); };
  const chooseFleet = (f: string | null) => { setFleet(f); setOpen(new Set()); reset(); };
  const showNotTold = () => { setQuick('none'); reset(); setTableOpen(true); scrollToTable(); };
  // Unnamed calls have no agent page: in the viewer's own fleet there's nothing to open; in someone else's, who owns it.
  const open = (a: { fleetId: string; agentId: string | null }) => {
    const mine = meta.get(a.fleetId)?.ownerUserId === viewerId;
    if (!a.agentId && mine) return null;
    return openInFleet({ meta, viewerId, consoleMode, activeFleet, nameOf }, a.fleetId, `/agents/${encodeURIComponent(a.agentId ?? '')}`, 'Open it');
  };
  const extra: Record<string, string> = fleet ? { fleet } : {};
  // Breakdown's closed line: the largest model provider's share, by the metric in use, never the No calls bar.
  // An agent calling two providers counts in both bars, so the agents share is out of the agents, not the bars' sum.
  const topBars = v2 ? barsOf(scoped, 'provider', metric).filter((b) => b.key !== NO_CALLS) : [];
  const top = topBars[0];
  const share = !top ? 0 : metric === 'agents' ? top.agents / Math.max(1, scoped.length) : top.v / Math.max(1e-9, topBars.reduce((n, b) => n + b.v, 0));
  const breakdownLine = top && share > 0
    ? `${top.key} ${Math.round(share * 100)}% of ${metric === 'agents' ? 'agents' : metric === 'calls' ? 'calls' : 'spend'} · ${t.providers} ${t.providers === 1 ? 'provider' : 'providers'}`
    : 'Nothing to show for this window';
  // Stable, so the field (memo) skips renders the table's paging and sorting cause.
  // The live feed counts the fleets the field shows: the one picked, and only those the snapshot could read.
  const inView = useCallback((f: string) => (!fleet || f === fleet) && !down.has(f), [fleet, down]);
  const toTable = useCallback(() => { setTableOpen(true); setToTableTick((n) => n + 1); }, []);
  const pickOrClear = useCallback((p: Pick) => { setPick((cur) => (samePick(cur, p) ? null : p)); setAgentKey(null); setPage(0); }, []);
  const regroup = useCallback((g: GroupBy) => { setGroupBy(g); setTableGrouped(true); setPage(0); }, []);
  const search = useCallback((v: string) => { setQ(v); setPage(0); }, []);

  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 16 }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'flex-end', justifyContent: 'space-between', gap: '12px 24px' }}>
        <p style={{ margin: 0, color: 'var(--tx2)', fontSize: 'var(--fs-md)' }}>
          {members} {members === 1 ? 'member' : 'members'} · {t.agents} {t.agents === 1 ? 'agent' : 'agents'} in {fleet ? '1 fleet' : `${counted} ${counted === 1 ? 'fleet' : 'fleets'}`} · {winLabel}{asOf ? ` · as of ${asOf}` : ''}
        </p>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
          <SegmentedControl<string> label="Time window" size={34} value={String(windowDays)}
            options={[{ value: '1', label: '24 hours' }, { value: '7', label: '7 days' }, { value: '30', label: '30 days' }]}
            onChange={(v) => router.push(tabHref('overview', Number(v) as OrgWindow, fleet ? { fleet } : {}))} />
          {!v2 && <SegmentedControl<Metric> label="Size the map by" size={34} value={metric}
            options={[{ value: 'agents', label: 'Agents' }, { value: 'calls', label: 'Calls' }, { value: 'spend', label: 'Spend' }]}
            onChange={(v) => { setMetric(v); setPick(null); setPage(0); }} />}
        </div>
      </div>

      <ScopeBanners unavailable={data.unavailable.length} capped={capped} nameOf={nameOf} />

      <section aria-label="Totals" className="wr-org-strip">
        <StatCard variant="card" label="Agents" value={String(t.agents)} sub={`${t.multiModel} call more than one model`} />
        <StatCard variant="card" label="Model providers" value={String(t.providers)} sub={`${t.models} models in use`} />
        <StatCard variant="card" label="Calls" value={fmtTokens(t.calls)} sub={winLabel} />
        <StatCard variant="card" label="Spend" value={fmtCost(t.costMicros)} sub="at list prices, est." />
        {t.notTold > 0 ? (
          <AlertTile label="Where it runs" value={`${t.notTold} not told`} sub="Show these agents" action="Lists them in the table" onClick={showNotTold} />
        ) : (
          <StatCard variant="card" label="Where it runs" value="All on record" sub="every agent has a setup" />
        )}
      </section>

      <section aria-label="Risk and controls" className="wr-org-links">
        <Link className="wr-org-link" href={tabHref('risk', windowDays, { ...extra, show: 'high' })}>
          <span><strong style={{ fontSize: 'var(--fs-xl)', color: strip.high ? 'var(--bad)' : 'var(--tx)' }}>{strip.high}</strong> <span style={{ color: 'var(--tx2)' }}>high-risk {strip.high === 1 ? 'agent' : 'agents'}{strip.highStale ? `, ${strip.highStale} not tested in 90 days` : ''}</span></span>
          <span style={{ color: 'var(--brand)', fontSize: 'var(--fs-sm)', whiteSpace: 'nowrap' }}>Risk and compliance</span>
        </Link>
        <Link className="wr-org-link" href={tabHref('risk', windowDays, extra)}>
          <span><strong style={{ fontSize: 'var(--fs-xl)', color: strip.gaps ? 'var(--warn)' : 'var(--ok)' }}>{strip.gaps}</strong> <span style={{ color: 'var(--tx2)' }}>{`${strip.gaps === 1 ? 'agent' : 'agents'} with a compliance gap · ${strip.regulations ? `${strip.regulations} ${strip.regulations === 1 ? 'regulation applies' : 'regulations apply'}` : 'no regulation applies yet'}`}</span></span>
          <span style={{ color: 'var(--brand)', fontSize: 'var(--fs-sm)', whiteSpace: 'nowrap' }}>See gaps</span>
        </Link>
        <Link className="wr-org-link" href={tabHref('controls', windowDays, extra)}>
          <span><strong style={{ fontSize: 'var(--fs-xl)', color: strip.controlsOff ? 'var(--warn)' : 'var(--ok)' }}>{strip.controlsOff}</strong> <span style={{ color: 'var(--tx2)' }}>controls off where a regulation applies</span></span>
          <span style={{ color: 'var(--brand)', fontSize: 'var(--fs-sm)', whiteSpace: 'nowrap' }}>Controls</span>
        </Link>
      </section>

      <FleetChips fleetIds={fleetIds} fleet={fleet} onFleet={chooseFleet} nameOf={nameOf} down={down} count={(f) => counts.get(f) ?? 0} total={all.length} />

      {v2 ? (
        <>
          <div className="wr-org-cols wr-org-cols--top" onKeyDown={(e) => { if (e.key === 'Escape' && (pick || agentKey)) { reset(); setOpen(new Set()); } }}>
            <Panel title="Every agent, one square each">
              <p style={{ margin: '-4px 0 14px', fontSize: 'var(--fs-sm)', color: 'var(--tx3)' }}>{`${winLabel[0].toUpperCase()}${winLabel.slice(1)}. Pick a square for the agent, or a group name for its totals.`}</p>
              <AgentField agents={scoped} groupBy={groupBy} onGroupBy={regroup} colour={colour} onColour={setColour}
                q={q} onSearch={search} pick={pick} onPick={pickOrClear}
                agentKey={agentKey} onAgent={setAgentKey} onShowTable={toTable} now={now} fleetOrder={fleetIds} nameOf={nameOf} windowLabel={winLabel}
                live inView={inView} capped={capped} />
            </Panel>
            <DetailPanel
              agent={agent} pick={pick} flows={flows} scoped={scoped} metric={metric} windowLabel={winLabel}
              fleetLabel={fleet ? `Fleet ${nameOf(fleet)}` : 'Whole organization'}
              controls={(id) => controls.get(id) ?? []}
              open={open} now={now}
              onAgent={setAgentKey} onShowNotTold={showNotTold}
              onClear={() => { reset(); setOpen(new Set()); }}
              nameOf={nameOf} onShowTable={toTable}
              hint={['Pick a square or a group', 'Each square is one agent. Change Group by to watch them move, or Colour by to see risk, providers or what’s busy.']}
            />
          </div>
          <Disclosure id="org-breakdown" title="Breakdown" summary={breakdownLine} open={breakdownOpen} onToggle={() => setBreakdownOpen((v) => !v)}>
            <BreakdownBars agents={scoped} fleets={fleet ? [fleet] : fleetIds} down={down} metric={metric}
              onMetric={(v) => { setMetric(v); setPage(0); }} pick={pick} onPick={pickOrClear} label={label} />
          </Disclosure>
        </>
      ) : (
      <div className="wr-org-cols">
        <Panel
          title={VIEW_TEXT[view][0]}
          actions={
            <SegmentedControl<View> label="View" value={view} onChange={setView}
              options={[{ value: 'map', label: 'Map' }, { value: 'fleets', label: 'Fleets' }, { value: 'providers', label: 'Providers' }]} />
          }
        >
          <p style={{ margin: '0 0 14px', fontSize: 'var(--fs-sm)', color: 'var(--tx3)' }}>{VIEW_TEXT[view][1]}</p>
          {view === 'map' && <FlowMapView map={map} metric={metric} pick={mapPick} onPick={(p) => { setPick(p); setAgentKey(null); setPage(0); }} onOpen={(c) => setOpen(new Set([...openCols, c]))} onRest={() => { setTableOpen(true); scrollToTable(); }} />}
          {view === 'fleets' && <FleetsView fleets={fleet ? [fleet] : fleetIds} unavailable={down} agents={scoped} metric={metric} label={label} onFleet={(f) => { setView('map'); chooseFleet(f); }} />}
          {view === 'providers' && <ProvidersView agents={scoped} metric={metric} onProvider={(p) => { setView('map'); setPick({ col: 'provider', key: p }); setAgentKey(null); setPage(0); }} />}
        </Panel>
        <DetailPanel
          agent={agent} pick={pick} flows={flows} scoped={scoped} metric={metric} windowLabel={winLabel}
          fleetLabel={fleet ? `Fleet ${nameOf(fleet)}` : 'Whole organization'}
          controls={(id) => controls.get(id) ?? []}
          open={open} now={now}
          onAgent={setAgentKey} onShowNotTold={showNotTold}
          onClear={() => { reset(); setOpen(new Set()); }}
        />
      </div>
      )}

      <AgentsTable
        title={pick ? `Agents: ${pick.col === 'fleet' ? nameOf(pick.key) : pick.col === 'group' && pick.by === 'risk' ? RISK_GROUP_LABEL[pick.key as RiskGroup] : pick.key}` : fleet ? `Agents in ${nameOf(fleet)}` : 'All agents'}
        rows={rows} quick={quick} onQuick={(v) => { setQuick(v); setPage(0); }} q={q} onSearch={search}
        sort={sort} dir={dir} onSort={(k) => { setDir(sort === k ? (dir === 1 ? -1 : 1) : k === 'name' ? 1 : -1); setSort(k); setPage(0); }}
        page={page} onPage={setPage} selected={agentKey} onOpen={setAgentKey} now={now}
        grouping={v2 ? { by: tableGrouped ? groupBy : 'none', onBy: (g) => { if (g === 'none') setTableGrouped(false); else regroup(g); }, fleetOrder: fleetIds, nameOf } : undefined}
        row={{ open: tableOpen, onToggle: () => setTableOpen((v) => !v) }}
      />

      {audit.length > 0 && <ActivityRow audit={audit} windowDays={windowDays} local={local} />}
    </div>
  );
}
