'use client';

import { Button, Panel } from '@whiteroom/ui';
import { fmtCost, fmtTokens } from '@/lib/format';
import { RISK_LABEL } from '@/lib/agent-register';
import { COLUMNS, flowMatches, gapOf, lastCallText, notTold, type Flow, type Metric, type OverviewAgent, type Pick, type Provider } from '@/lib/org-overview';
import type { SnapshotControl } from '@/lib/org-snapshot';
import { metricText, providerColor, SourceTag } from './bits';

function Bars({ title, rows }: { title: string; rows: Array<{ label: string; text: string; pct: number; color: string }> }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 9 }}>
      <div style={{ fontSize: 'var(--fs-md)', fontWeight: 600 }}>{title}</div>
      {rows.map((r, i) => (
        <div key={`${i}|${r.label}`}>
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, fontSize: 'var(--fs-sm)' }}>
            <span style={{ minWidth: 0, overflowWrap: 'anywhere' }}>{r.label}</span>
            <span style={{ color: 'var(--tx2)', fontVariantNumeric: 'tabular-nums' }}>{r.text}</span>
          </div>
          <div style={{ height: 6, background: 'var(--track)', borderRadius: 3, marginTop: 4 }}>
            <div style={{ height: 6, borderRadius: 3, width: `${Math.max(3, r.pct).toFixed(0)}%`, background: r.color }} />
          </div>
        </div>
      ))}
    </div>
  );
}

function Stats({ items }: { items: Array<{ v: string; l: string }> }) {
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(6.5em, 1fr))', gap: '12px 10px' }}>
      {items.map((s) => (
        <div key={s.l}>
          <div style={{ fontSize: 'var(--fs-xl)', fontWeight: 600, fontVariantNumeric: 'tabular-nums', lineHeight: 1.15, whiteSpace: 'nowrap' }}>{s.v}</div>
          <div style={{ fontSize: 'var(--fs-sm)', color: 'var(--tx2)' }}>{s.l}</div>
        </div>
      ))}
    </div>
  );
}

/**
 * The side panel (spec §3.2.6): nothing picked, a box picked, or an agent
 * picked. An agent links to its fleet only when the viewer owns that fleet;
 * otherwise it names the owner, who changes it there (D7).
 */
export function DetailPanel({ agent, pick, flows, scoped, metric, windowLabel, fleetLabel, controls, ownerOf, openHref, now, onAgent, onShowNotTold, onClear }: {
  agent: OverviewAgent | null;
  pick: Pick | null;
  flows: Flow[];
  scoped: OverviewAgent[];
  metric: Metric;
  windowLabel: string;
  fleetLabel: string;
  controls: (fleetId: string) => SnapshotControl[];
  ownerOf: (fleetId: string) => string | null;
  openHref: (a: OverviewAgent) => string | null;
  now: number;
  onAgent: (key: string) => void;
  onShowNotTold: () => void;
  onClear: () => void;
}) {
  const kicker = (t: string) => <div style={{ fontSize: 'var(--fs-sm)', color: 'var(--tx3)' }}>{t}</div>;
  const title = (t: string, mono = false) => <h2 style={{ margin: '2px 0 0', fontSize: 'var(--fs-xl)', fontWeight: 600, overflowWrap: 'anywhere', ...(mono ? { fontFamily: 'var(--font-mono)' } : {}) }}>{t}</h2>;
  const note = (t: string) => <p style={{ fontSize: 'var(--fs-sm)', color: 'var(--tx2)', margin: '4px 0 0', lineHeight: 1.45 }}>{t}</p>;
  const clear = <Button variant="secondary" size={36} onClick={onClear}>Clear selection</Button>;

  let body: React.ReactNode;
  if (agent) {
    const served = agent.models[0];
    const enforced = controls(agent.fleetId).filter((c) => c.mode === 'enforce').length;
    const gap = agent.regulated ? gapOf(agent, now) : null;
    const href = openHref(agent);
    const owner = ownerOf(agent.fleetId);
    body = (
      <>
        <div>
          {kicker(`Agent in ${agent.fleetId}`)}
          {title(agent.name, true)}
          {note(agent.models.length > 1 ? `Calls ${agent.models.length} models; its calls split by model below.` : agent.models.length ? 'Calls one model.' : `No calls in the ${windowLabel}.`)}
        </div>
        <Stats items={[{ v: fmtTokens(agent.calls), l: `calls, ${windowLabel}` }, { v: fmtCost(agent.costMicros), l: `spend, ${windowLabel}` }, { v: lastCallText(agent.lastCallHour, now), l: 'last call' }]} />
        <dl className="wr-org-facts">
          <dt>Runs on</dt><dd>{agent.runsOn.value} <SourceTag source={agent.runsOn.source} /></dd>
          <dt>Platform</dt><dd>{agent.platform.value} <SourceTag source={agent.platform.source} /></dd>
          {served && <><dt>Model served from</dt><dd>{served.servedFrom} <SourceTag source={served.servedTag} /></dd></>}
          <dt>Risk</dt><dd>{agent.risk ? RISK_LABEL[agent.risk] : 'Not rated'} <SourceTag source={agent.risk ? 'told' : 'none'} /></dd>
          <dt>Last tested</dt><dd>{agent.lastTestedOn ?? 'Never'} {gap && <span style={{ color: 'var(--warn)', fontSize: 'var(--fs-sm)' }}>{gap}</span>}</dd>
          <dt>Controls in its fleet</dt><dd>{enforced} enforced <SourceTag source="seen" /></dd>
        </dl>
        {agent.models.length > 0 && (
          <Bars title="Models, share of calls" rows={agent.models.map((m) => ({ label: agent.models.filter((x) => x.model === m.model).length > 1 ? `${m.model} (${m.provider})` : m.model, text: `${Math.round(m.share * 100)}%`, pct: m.share * 100, color: providerColor(m.provider) }))} />
        )}
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
          {href
            ? <a href={href} className="wr-btn wr-btn--primary wr-btn--h36" style={{ textDecoration: 'none' }}>Open in its fleet</a>
            : owner && <span style={{ fontSize: 'var(--fs-sm)', color: 'var(--tx2)' }}>Its owner, {owner}, changes it in their fleet.</span>}
          {clear}
        </div>
      </>
    );
  } else if (pick) {
    const col = COLUMNS.find((c) => c.key === pick.col)!;
    const pf = flows.filter((f) => flowMatches(f, pick));
    const agents = new Set(pf.map((f) => f.agent.key));
    const calls = pf.reduce((t, f) => t + f.m.calls, 0), allCalls = flows.reduce((t, f) => t + f.m.calls, 0) || 1;
    const spend = pf.reduce((t, f) => t + f.m.costMicros, 0);
    const by = pick.col === 'provider' ? 'model' : 'provider';
    const sums = new Map<string, { v: number; ids: Set<string>; provider: Provider }>();
    for (const f of pf) {
      const k = by === 'model' ? f.model : f.provider;
      const e = sums.get(k) ?? sums.set(k, { v: 0, ids: new Set(), provider: f.m.provider }).get(k)!;
      e.v += f.w; e.ids.add(f.agent.key);
    }
    const rows = [...sums.entries()].sort((a, b) => b[1].v - a[1].v).slice(0, 6);
    const max = rows[0]?.[1].v || 1;
    const inferred = pick.col === 'platform' ? scoped.filter((a) => a.platform.value === pick.key && a.platform.source === 'inferred').length : 0;
    body = (
      <>
        <div>
          {kicker(col.label)}
          {title(pick.key)}
          {note(`${col.source === 'Seen by WhiteRoom' ? 'Seen on calls through WhiteRoom' : 'From agent registers'}${inferred ? `. ${inferred} of ${agents.size} inferred from a Bedrock or Azure endpoint.` : '.'}`)}
        </div>
        <Stats items={[{ v: String(agents.size), l: agents.size === 1 ? 'agent' : 'agents' }, { v: fmtTokens(calls), l: `calls, ${Math.round((calls / allCalls) * 100)}% of all` }, { v: fmtCost(spend), l: `spend, ${windowLabel}` }]} />
        <Bars title={by === 'model' ? 'By model' : 'By model provider'} rows={rows.map(([label, e]) => ({ label, text: metricText(metric, e.v, e.ids.size), pct: (e.v / max) * 100, color: providerColor(e.provider) }))} />
        <div>{clear}</div>
      </>
    );
  } else {
    const unknown = scoped.filter(notTold);
    body = (
      <>
        <div>
          {kicker(fleetLabel)}
          {title('Pick something to trace')}
          {note('Choose a box in the map to follow its agents to their models, or an agent in the table to see its setup.')}
        </div>
        {unknown.length > 0 && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <div style={{ fontSize: 'var(--fs-md)', fontWeight: 600, color: 'var(--warn)' }}>No setup on record</div>
            {unknown.slice(0, 5).map((a) => (
              <button key={a.key} type="button" className="wr-org-row" onClick={() => onAgent(a.key)} style={{ gridTemplateColumns: '1fr auto', minHeight: 40, padding: '9px 0' }}>
                <span className="wr-org-mono" style={{ fontSize: 'var(--fs-sm)', overflowWrap: 'anywhere' }}>{a.name}</span>
                <span style={{ color: 'var(--tx2)', fontSize: 'var(--fs-sm)' }}>{a.fleetId}</span>
              </button>
            ))}
            <button type="button" onClick={onShowNotTold} className="wr-link" style={{ alignSelf: 'flex-start', background: 'none', border: 0, padding: '6px 0', color: 'var(--brand)', fontWeight: 600, font: 'inherit', cursor: 'pointer', minHeight: 40 }}>
              Show all {unknown.length} in the table
            </button>
          </div>
        )}
      </>
    );
  }
  return (
    <Panel className="wr-org-detail">
      <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>{body}</div>
    </Panel>
  );
}
