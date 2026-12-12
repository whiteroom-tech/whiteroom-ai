'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Banner, Panel, SegmentedControl, StatCard } from '@whiteroom/ui';
import { fmtCost, fmtTokens } from '@/lib/format';
import { tabHref } from '@/lib/org-console';
import { getFleetCredentials } from '@/lib/fleet-credentials';
import type { OrgWindow } from '@/lib/org-window';
import type { OrgAuditEntry, OrgFleetRow } from '@/lib/organizations';
import type { OrgRegisterRow, SnapshotFleet } from '@/lib/org-snapshot';
import {
  buildAgents, buildMap, flowsOf, riskStrip, tableRows, tiles,
  type ColumnKey, type Metric, type MapPick, type Quick, type SortKey,
} from '@/lib/org-overview';
import { FlowMapView } from './FlowMapView';
import { DetailPanel } from './DetailPanel';
import { AgentsTable } from './AgentsTable';
import { FleetsView, ProvidersView } from './CardViews';
import { ActivityRow } from './ActivityRow';

export interface OverviewData {
  fleets: SnapshotFleet[];
  unavailable: string[];
  asOf: string | null;
  register: OrgRegisterRow[];
  /** `?fleet=`, already checked against the org's fleets. */
  fleet: string | null;
}

const WINDOW_LABEL: Record<OrgWindow, string> = { 1: 'last 24 hours', 7: 'last 7 days', 30: 'last 30 days' };
type View = 'map' | 'fleets' | 'providers';
const VIEW_TEXT: Record<View, [string, string]> = {
  map: ['Where they run, and which models they call', 'Pick a box to trace it. Strand colour is the model provider.'],
  fleets: ['By fleet', 'Bar colour is the model provider. Pick a fleet to see it on the map.'],
  providers: ['By model provider', 'Pick a provider to trace it on the map.'],
};

/** The org console's Overview (spec §3.2), from the snapshot the page read for this request. */
export function OverviewTab({ data, orgFleets, members, audit, windowDays, viewerId, consoleMode }: {
  data: OverviewData;
  orgFleets: OrgFleetRow[];
  members: number;
  audit: OrgAuditEntry[];
  windowDays: OrgWindow;
  viewerId: string;
  consoleMode: boolean;
}) {
  const router = useRouter();
  // Server and first client render use the snapshot's time, so they match; after mount, the browser's clock and time zone.
  const [now, setNow] = useState(() => (data.asOf ? Date.parse(data.asOf) : 0));
  const [local, setLocal] = useState(false);
  const [metric, setMetric] = useState<Metric>('agents');
  const [view, setView] = useState<View>('map');
  const [fleet, setFleet] = useState<string | null>(data.fleet);
  const [pick, setPick] = useState<MapPick | null>(null);
  const [openCols, setOpen] = useState<Set<ColumnKey>>(new Set());
  const [agentKey, setAgentKey] = useState<string | null>(null);
  const [quick, setQuick] = useState<Quick>('all');
  const [q, setQ] = useState('');
  const [sort, setSort] = useState<SortKey>('spend');
  const [dir, setDir] = useState<1 | -1>(-1);
  const [page, setPage] = useState(0);
  // The fleet this browser has open: /agents/<id> shows that fleet's agent.
  const [activeFleet, setActiveFleet] = useState<string | null>(null);
  useEffect(() => { setActiveFleet(getFleetCredentials().fleetId); setNow(Date.now()); setLocal(true); }, []);

  const all = useMemo(() => buildAgents(data.fleets, data.register, data.unavailable), [data]);
  const scoped = useMemo(() => (fleet ? all.filter((a) => a.fleetId === fleet) : all), [all, fleet]);
  const counts = useMemo(() => {
    const c = new Map<string, number>();
    for (const a of all) c.set(a.fleetId, (c.get(a.fleetId) ?? 0) + 1);
    return c;
  }, [all]);
  const flows = useMemo(() => flowsOf(scoped, metric), [scoped, metric]);
  const map = useMemo(() => buildMap(flows, pick, openCols), [flows, pick, openCols]);
  const t = tiles(scoped);
  const strip = riskStrip(scoped, fleet ? data.fleets.filter((f) => f.fleetId === fleet) : data.fleets, now);
  const rows = tableRows(scoped, pick, quick, q, sort, dir);
  const agent = agentKey ? all.find((a) => a.key === agentKey) ?? null : null;
  // The org's fleets the engine answered for, plus those it couldn't (said so); not ones it doesn't know.
  const down = new Set(data.unavailable);
  const known = new Set(data.fleets.filter((f) => f.exists).map((f) => f.fleetId));
  const fleetIds = orgFleets.map((f) => f.fleetId).filter((id) => known.has(id) || down.has(id));
  const counted = fleetIds.filter((id) => !down.has(id)).length;
  const meta = new Map(orgFleets.map((f) => [f.fleetId, f]));
  const controls = new Map(data.fleets.flatMap((f) => (f.exists ? [[f.fleetId, f.controls] as const] : [])));
  const capped = data.fleets.filter((f) => f.exists && f.truncated).map((f) => f.fleetId);
  const nameOf = (id: string) => meta.get(id)?.label || id;
  const label = (id: string) => [meta.get(id)?.label, meta.get(id)?.ownerEmail].filter(Boolean).join(' · ');
  const winLabel = WINDOW_LABEL[windowDays];
  const asOf = data.asOf && local ? new Date(data.asOf).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }) : null;
  const reset = () => { setPick(null); setAgentKey(null); setPage(0); };
  const chooseFleet = (f: string | null) => { setFleet(f); setOpen(new Set()); reset(); };
  const showNotTold = () => { setQuick('none'); reset(); document.getElementById('org-agents')?.scrollIntoView({ behavior: 'smooth' }); };
  // A link only to the viewer's own fleet, and only when it's the one open in this browser:
  // /agents/<id> shows the open fleet's agent. The console host can't see which fleet the
  // app has open (storage is per site), so there it says where to open it. Otherwise, who owns it.
  const open = (a: { fleetId: string; agentId: string | null }) => {
    const owner = meta.get(a.fleetId);
    if (!owner) return null;
    if (owner.ownerUserId !== viewerId) return { note: `Its owner, ${owner.ownerEmail ?? 'a member'}, changes it in their fleet.` };
    if (!a.agentId) return null;
    if (consoleMode) return { note: `It's in your fleet ${nameOf(a.fleetId)}. Open it in the WhiteRoom app with that fleet selected.` };
    if (a.fleetId !== activeFleet) return { note: `It's in your fleet ${nameOf(a.fleetId)}. Switch to that fleet to open it.` };
    return { href: `/agents/${encodeURIComponent(a.agentId)}` };
  };
  const extra: Record<string, string> = fleet ? { fleet } : {};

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
          <SegmentedControl<Metric> label="Size the map by" size={34} value={metric}
            options={[{ value: 'agents', label: 'Agents' }, { value: 'calls', label: 'Calls' }, { value: 'spend', label: 'Spend' }]}
            onChange={(v) => { setMetric(v); setPick(null); setPage(0); }} />
        </div>
      </div>

      {data.unavailable.length > 0 && (
        <Banner variant="warn">
          {data.unavailable.length === 1 ? '1 fleet is' : `${data.unavailable.length} fleets are`} not available right now, so {data.unavailable.length === 1 ? 'its' : 'their'} agents aren&apos;t counted here. Reload in a minute.
        </Banner>
      )}
      {capped.length > 0 && (
        <Banner variant="info">
          {capped.map(nameOf).join(', ')} {capped.length === 1 ? 'has' : 'have'} more agents than this page lists: it shows the busiest in each, so totals here are lower than the real ones.
        </Banner>
      )}

      <section aria-label="Totals" className="wr-org-strip">
        <StatCard variant="card" label="Agents" value={String(t.agents)} sub={`${t.multiModel} call more than one model`} />
        <StatCard variant="card" label="Model providers" value={String(t.providers)} sub={`${t.models} models in use`} />
        <StatCard variant="card" label="Calls" value={fmtTokens(t.calls)} sub={winLabel} />
        <StatCard variant="card" label="Spend" value={fmtCost(t.costMicros)} sub="at list prices, est." />
        {t.notTold > 0 ? (
          <button type="button" className="wr-org-alert" onClick={showNotTold}>
            <div style={{ fontSize: 'var(--fs-sm)', fontWeight: 500 }}>Where it runs</div>
            <div style={{ fontSize: 'var(--fs-num, 2.375rem)', fontWeight: 600, lineHeight: 1.2, marginTop: 6 }}>{t.notTold} not told</div>
            <div style={{ fontSize: 'var(--fs-sm)', marginTop: 6 }}>Show these agents</div>
          </button>
        ) : (
          <StatCard variant="card" label="Where it runs" value="All on record" sub="every agent has a setup" />
        )}
      </section>

      <section aria-label="Risk and controls" className="wr-org-links">
        <Link className="wr-org-link" href={tabHref('risk', windowDays, extra)}>
          <span><strong style={{ fontSize: 'var(--fs-xl)', color: strip.high ? 'var(--bad)' : 'var(--tx)' }}>{strip.high}</strong> <span style={{ color: 'var(--tx2)' }}>high-risk {strip.high === 1 ? 'agent' : 'agents'}{strip.highStale ? `, ${strip.highStale} not tested in 90 days` : ''}</span></span>
          <span style={{ color: 'var(--brand)', fontSize: 'var(--fs-sm)', whiteSpace: 'nowrap' }}>Risk and compliance</span>
        </Link>
        <Link className="wr-org-link" href={tabHref('risk', windowDays, extra)}>
          <span><strong style={{ fontSize: 'var(--fs-xl)', color: strip.gaps ? 'var(--warn)' : 'var(--ok)' }}>{strip.gaps}</strong> <span style={{ color: 'var(--tx2)' }}>{strip.regulations ? `compliance ${strip.gaps === 1 ? 'gap' : 'gaps'} across ${strip.regulations} ${strip.regulations === 1 ? 'regulation' : 'regulations'} that apply` : 'compliance gaps: no regulation applies yet'}</span></span>
          <span style={{ color: 'var(--brand)', fontSize: 'var(--fs-sm)', whiteSpace: 'nowrap' }}>See gaps</span>
        </Link>
        <Link className="wr-org-link" href={tabHref('controls', windowDays, extra)}>
          <span><strong style={{ fontSize: 'var(--fs-xl)', color: strip.controlsOff ? 'var(--warn)' : 'var(--ok)' }}>{strip.controlsOff}</strong> <span style={{ color: 'var(--tx2)' }}>controls off where a regulation applies</span></span>
          <span style={{ color: 'var(--brand)', fontSize: 'var(--fs-sm)', whiteSpace: 'nowrap' }}>Controls</span>
        </Link>
      </section>

      <div role="group" aria-label="Fleet" className="wr-org-chips">
        {[null, ...fleetIds].map((f) => (
          <button key={f ?? 'all'} type="button" className="wr-org-chip" aria-pressed={fleet === f} onClick={() => chooseFleet(f)}>
            {f ? nameOf(f) : 'All fleets'}<span>{f && down.has(f) ? 'not available' : f ? counts.get(f) ?? 0 : all.length}</span>
          </button>
        ))}
      </div>

      <div className="wr-org-cols">
        <Panel
          title={VIEW_TEXT[view][0]}
          actions={
            <SegmentedControl<View> label="View" value={view} onChange={setView}
              options={[{ value: 'map', label: 'Map' }, { value: 'fleets', label: 'Fleets' }, { value: 'providers', label: 'Providers' }]} />
          }
        >
          <p style={{ margin: '0 0 14px', fontSize: 'var(--fs-sm)', color: 'var(--tx3)' }}>{VIEW_TEXT[view][1]}</p>
          {view === 'map' && <FlowMapView map={map} metric={metric} pick={pick} onPick={(p) => { setPick(p); setAgentKey(null); setPage(0); }} onOpen={(c) => setOpen(new Set([...openCols, c]))} onRest={() => document.getElementById('org-agents')?.scrollIntoView({ behavior: 'smooth' })} />}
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

      <AgentsTable
        title={pick ? `Agents: ${pick.key}` : fleet ? `Agents in ${nameOf(fleet)}` : 'All agents'}
        rows={rows} quick={quick} onQuick={(v) => { setQuick(v); setPage(0); }} q={q} onSearch={(v) => { setQ(v); setPage(0); }}
        sort={sort} dir={dir} onSort={(k) => { setDir(sort === k ? (dir === 1 ? -1 : 1) : k === 'name' ? 1 : -1); setSort(k); setPage(0); }}
        page={page} onPage={setPage} selected={agentKey} onOpen={setAgentKey} now={now}
      />

      {audit.length > 0 && <ActivityRow audit={audit} windowDays={windowDays} local={local} />}
    </div>
  );
}
