'use client';

import { fmtCost, fmtTokens } from '@/lib/format';
import { PROVIDERS, type Metric, type OverviewAgent, type Provider } from '@/lib/org-overview';
import { metricText, ProviderDot, providerColor } from './bits';

const weight = (metric: Metric, m: OverviewAgent['models'][number]) => (metric === 'agents' ? m.share : metric === 'calls' ? m.calls : m.costMicros);

/** Fleets view (spec §3.2.5): one row per fleet, its bar split by provider; a row opens the map for that fleet. */
export function FleetsView({ fleets, agents, metric, label, onFleet }: {
  fleets: string[];
  agents: OverviewAgent[];
  metric: Metric;
  label: (fleetId: string) => string;
  onFleet: (fleetId: string) => void;
}) {
  const rows = fleets.map((f) => {
    const as = agents.filter((a) => a.fleetId === f);
    const byP = new Map<Provider, number>();
    for (const a of as) for (const m of a.models) byP.set(m.provider, (byP.get(m.provider) ?? 0) + weight(metric, m));
    return { f, as, byP, v: [...byP.values()].reduce((t, x) => t + x, 0) };
  });
  const max = Math.max(1e-9, ...rows.map((r) => r.v));
  return (
    <div style={{ display: 'flex', flexDirection: 'column' }}>
      {rows.map((r) => (
        <button key={r.f} type="button" className="wr-org-row" onClick={() => onFleet(r.f)} style={{ gridTemplateColumns: 'minmax(0,1.2fr) minmax(0,2.4fr) 120px' }}>
          <span style={{ minWidth: 0 }}>
            <span className="wr-org-mono" style={{ display: 'block', fontWeight: 600, overflowWrap: 'anywhere' }}>{r.f}</span>
            <span style={{ display: 'block', fontSize: 'var(--fs-sm)', color: 'var(--tx3)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{label(r.f)}</span>
          </span>
          <span className="wr-org-bar" aria-hidden="true">
            {PROVIDERS.filter((p) => r.byP.get(p)).map((p) => <span key={p} style={{ display: 'block', height: 10, background: providerColor(p), width: `${((r.byP.get(p)! / max) * 100).toFixed(1)}%` }} />)}
          </span>
          <span style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
            <span style={{ display: 'block', fontWeight: 600 }}>{metricText(metric, r.v, r.as.length)}</span>
            <span style={{ display: 'block', fontSize: 'var(--fs-sm)', color: 'var(--tx3)' }}>{metric === 'spend' ? `${r.as.length} agents` : `${fmtCost(r.as.reduce((t, a) => t + a.costMicros, 0))} spend`}</span>
          </span>
        </button>
      ))}
    </div>
  );
}

/** Providers view: one row per model provider with where it's served from, share, agents, calls, spend and models. */
export function ProvidersView({ agents, metric, onProvider }: { agents: OverviewAgent[]; metric: Metric; onProvider: (p: Provider) => void }) {
  const agg = new Map<Provider, { v: number; ids: Set<string>; calls: number; spend: number; models: Set<string>; served: Set<string> }>();
  for (const a of agents) for (const m of a.models) {
    const e = agg.get(m.provider) ?? agg.set(m.provider, { v: 0, ids: new Set(), calls: 0, spend: 0, models: new Set(), served: new Set() }).get(m.provider)!;
    e.v += weight(metric, m); e.ids.add(a.key); e.calls += m.calls; e.spend += m.costMicros; e.models.add(m.model); e.served.add(m.servedFrom);
  }
  const total = [...agg.values()].reduce((t, e) => t + e.v, 0) || 1;
  const list = PROVIDERS.filter((p) => agg.has(p)).sort((x, y) => agg.get(y)!.v - agg.get(x)!.v);
  const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div className="wr-org-bar" aria-hidden="true" style={{ height: 14 }}>
        {list.map((p) => <span key={p} style={{ display: 'block', height: 14, background: providerColor(p), width: `${((agg.get(p)!.v / total) * 100).toFixed(1)}%` }} />)}
      </div>
      <div style={{ display: 'flex', flexDirection: 'column' }}>
        {list.map((p) => {
          const e = agg.get(p)!;
          return (
            <button key={p} type="button" className="wr-org-row" onClick={() => onProvider(p)} style={{ gridTemplateColumns: 'minmax(0,1.4fr) 70px minmax(0,2fr)' }}>
              <span style={{ display: 'inline-flex', gap: 10, alignItems: 'center', minWidth: 0 }}>
                <ProviderDot provider={p} />
                <span><span style={{ display: 'block', fontWeight: 600 }}>{p}</span><span style={{ display: 'block', fontSize: 'var(--fs-sm)', color: 'var(--tx3)' }}>{[...e.served].join(', ')}</span></span>
              </span>
              <span style={{ fontSize: 'var(--fs-xl)', fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>{Math.round((e.v / total) * 100)}%</span>
              <span style={{ fontSize: 'var(--fs-sm)', color: 'var(--tx2)', fontVariantNumeric: 'tabular-nums' }}>
                {plural(e.ids.size, 'agent')} · {fmtTokens(e.calls)} calls · {fmtCost(e.spend)} · {plural(e.models.size, 'model')}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
