'use client';

import { Button, MeterBar, Panel, type ChartToken } from '@whiteroom/ui';
import { fmtCost, fmtTokens } from '@/lib/format';
import { RISK_LABEL } from '@/lib/agent-register';
import {
  agentMatches, COLUMNS, flowMatches, flowsOf, gapOf, GROUP_BY_LABEL, isColumnPick, lastCallText, notTold, PROVIDER_TOKEN, riskGroupOf, RISK_GROUP_LABEL,
  type Flow, type Metric, type OverviewAgent, type Pick, type Provider, type RiskGroup,
} from '@/lib/org-overview';
import { activityOf } from '@/lib/org-field';
import type { SnapshotControl } from '@/lib/org-snapshot';
import { metricText, SourceTag } from './bits';

function Bars({ title, rows }: { title: string; rows: Array<{ label: string; text: string; value: number; max: number; token: ChartToken }> }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 9 }}>
      <div style={{ fontSize: 'var(--fs-md)', fontWeight: 600 }}>{title}</div>
      {rows.map((r, i) => (
        <div key={`${i}|${r.label}`}>
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, fontSize: 'var(--fs-sm)' }}>
            <span style={{ minWidth: 0, overflowWrap: 'anywhere' }}>{r.label}</span>
            <span style={{ color: 'var(--tx2)', fontVariantNumeric: 'tabular-nums' }}>{r.text}</span>
          </div>
          <div style={{ marginTop: 4 }}><MeterBar value={r.value} max={r.max} token={r.token} label={`${title}: ${r.label}`} format={() => r.text} interactive={false} /></div>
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

const RISK_NOTE: Record<RiskGroup, string> = {
  high: 'Rated high risk in their fleet’s register.',
  unrated: 'No risk rating in their fleet’s register yet. Risk and compliance counts these as gaps too.',
  gap: 'Rated, not high risk, and short on testing in the last 90 days or evidence on file.',
  ok: 'Rated, and nothing missing on record.',
  out: 'Unnamed calls and retired agents: not counted in risk.',
};

/**
 * The side panel (spec §3.2.6): nothing picked, a box picked, or an agent
 * picked. An agent links to its fleet only when the viewer owns that fleet;
 * otherwise it names the owner, who changes it there (D7).
 */
export function DetailPanel({ agent, pick, flows, scoped, metric, windowLabel, fleetLabel, controls, open, now, onAgent, onShowNotTold, onClear, nameOf = (f) => f, onShowTable, hint }: {
  agent: OverviewAgent | null;
  pick: Pick | null;
  flows: Flow[];
  scoped: OverviewAgent[];
  metric: Metric;
  windowLabel: string;
  fleetLabel: string;
  controls: (fleetId: string) => SnapshotControl[];
  /** How to reach the agent in its fleet: a link, or a line saying who or what. */
  open: (a: OverviewAgent) => { href: string } | { note: string } | null;
  now: number;
  onAgent: (key: string) => void;
  onShowNotTold: () => void;
  onClear: () => void;
  /** A fleet's name, for a fleet pick. */
  nameOf?: (fleetId: string) => string;
  /** Scrolls to the table, which a pick already filters. */
  onShowTable?: () => void;
  /** Title and line with nothing picked. */
  hint?: [string, string];
}) {
  const kicker = (t: string) => <div style={{ fontSize: 'var(--fs-sm)', color: 'var(--tx3)' }}>{t}</div>;
  const title = (t: string, mono = false) => <h2 style={{ margin: '2px 0 0', fontSize: 'var(--fs-xl)', fontWeight: 600, overflowWrap: 'anywhere', ...(mono ? { fontFamily: 'var(--font-mono)' } : {}) }}>{t}</h2>;
  const note = (t: string) => <p style={{ fontSize: 'var(--fs-sm)', color: 'var(--tx2)', margin: '4px 0 0', lineHeight: 1.45 }}>{t}</p>;
  const clear = <Button variant="secondary" size={36} onClick={onClear}>Clear selection</Button>;

  let body: React.ReactNode;
  if (agent) {
    const served = agent.models[0];
    const modes = controls(agent.fleetId).map((c) => c.mode);
    const enforced = modes.filter((m) => m === 'enforce').length;
    // Alert only stops nothing: said apart, as on the Controls tab.
    const alerting = modes.filter((m) => m === 'alert').length;
    const gap = agent.regulations.length > 0 && agent.agentId !== null ? gapOf(agent, now) : null;
    const how = open(agent);
    body = (
      <>
        <div>
          {kicker(`Agent in ${agent.fleetId}`)}
          {title(agent.name, true)}
          {note(agent.models.length > 1 ? `Calls ${agent.models.length} models.` : agent.models.length ? 'Calls one model.' : `No calls in the ${windowLabel}.`)}
        </div>
        <Stats items={[{ v: fmtTokens(agent.calls), l: `calls, ${windowLabel}` }, { v: fmtCost(agent.costMicros), l: `spend, ${windowLabel}` }, { v: lastCallText(agent.lastCallHour, now), l: 'last call' }]} />
        <dl className="wr-org-facts">
          <dt>Runs on</dt><dd>{agent.runsOn.value} <SourceTag source={agent.runsOn.source} /></dd>
          <dt>Platform</dt><dd>{agent.platform.value} <SourceTag source={agent.platform.source} /></dd>
          {served && <><dt>Model served from</dt><dd>{served.servedFrom} <SourceTag source={served.servedTag} /></dd></>}
          <dt>Risk</dt><dd>{agent.risk ? RISK_LABEL[agent.risk] : 'Not rated'} <SourceTag source={agent.risk ? 'told' : 'none'} /></dd>
          <dt>Last tested</dt><dd>{agent.lastTestedOn ?? 'Never'} {gap && <span style={{ color: 'var(--warn)', fontSize: 'var(--fs-sm)' }}>{gap}</span>}</dd>
          <dt>Controls in its fleet</dt><dd>{enforced} enforced{alerting > 0 ? `, ${alerting} alert only` : ''} <SourceTag source="seen" /></dd>
        </dl>
        {agent.models.length > 0 && (
          <Bars title="Models, share of calls" rows={agent.models.map((m) => ({ label: agent.models.filter((x) => x.model === m.model).length > 1 ? `${m.model} (${m.provider})` : m.model, text: `${Math.round(m.share * 100)}%`, value: m.share, max: 1, token: PROVIDER_TOKEN[m.provider] }))} />
        )}
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
          {how && ('href' in how
            ? <a href={how.href} className="wr-btn wr-btn--primary wr-btn--h36" style={{ textDecoration: 'none' }}>Open in its fleet</a>
            : <span style={{ fontSize: 'var(--fs-sm)', color: 'var(--tx2)' }}>{how.note}</span>)}
          {clear}
        </div>
      </>
    );
  } else if (pick && !isColumnPick(pick)) {
    // A fleet or a field group: the agents in it, whole.
    const members = scoped.filter((a) => agentMatches(a, pick, now));
    const ids = new Set(members.map((a) => a.key));
    const spend = members.reduce((t, a) => t + a.costMicros, 0);
    const high = members.filter((a) => riskGroupOf(a, now) === 'high').length;
    const active = members.filter((a) => activityOf(a.lastCallHour, now) === 'now').length;
    const sums = new Map<Provider, number>();
    for (const f of flows) if (ids.has(f.agent.key)) sums.set(f.m.provider, (sums.get(f.m.provider) ?? 0) + f.w);
    const rows = [...sums.entries()].sort((a, b) => b[1] - a[1]);
    const max = rows[0]?.[1] || 1;
    const top = [...members].sort((a, b) => b.costMicros - a.costMicros || a.name.localeCompare(b.name)).slice(0, 3);
    const risk = pick.col === 'group' && pick.by === 'risk' ? (pick.key as RiskGroup) : null;
    body = (
      <>
        <div>
          {kicker(pick.col === 'fleet' ? 'Fleet' : GROUP_BY_LABEL[pick.by])}
          {title(pick.col === 'fleet' ? nameOf(pick.key) : risk ? RISK_GROUP_LABEL[risk] : pick.key, pick.col === 'fleet')}
          {pick.col === 'fleet' && nameOf(pick.key) !== pick.key && note(pick.key)}
          {risk && note(RISK_NOTE[risk])}
        </div>
        <Stats items={[
          { v: String(members.length), l: members.length === 1 ? 'agent' : 'agents' },
          { v: fmtCost(spend), l: `spend, ${windowLabel}` },
          { v: String(high), l: 'high risk' },
          { v: String(active), l: 'called this hour or last' },
        ]} />
        {rows.length > 0 && <Bars title="By model provider" rows={rows.map(([p, v]) => ({ label: p, text: metric === 'agents' ? `${Math.round(v * 10) / 10} of ${members.length}` : metricText(metric, v, 0), value: v, max, token: PROVIDER_TOKEN[p] }))} />}
        {top.length > 0 && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
            <div style={{ fontSize: 'var(--fs-md)', fontWeight: 600 }}>Top by spend</div>
            {top.map((a) => (
              <button key={a.key} type="button" className="wr-org-row" onClick={() => onAgent(a.key)} style={{ gridTemplateColumns: '1fr auto', minHeight: 40, padding: '9px 0' }}>
                <span className="wr-org-mono" style={{ fontSize: 'var(--fs-sm)', overflowWrap: 'anywhere' }}>{a.name}</span>
                <span style={{ color: 'var(--tx2)', fontSize: 'var(--fs-sm)', fontVariantNumeric: 'tabular-nums' }}>{fmtCost(a.costMicros)}</span>
              </button>
            ))}
          </div>
        )}
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
          {onShowTable && <Button variant="primary" size={36} onClick={onShowTable}>Show in table</Button>}
          {clear}
        </div>
      </>
    );
  } else if (pick) {
    const col = COLUMNS.find((c) => c.key === pick.col)!;
    // The pick's facts come from every agent and model in view, whatever sizes the map
    // (a Spend map leaves out unpriced models); only the bars below follow the metric.
    const every = flowsOf(scoped, 'agents');
    const ef = every.filter((f) => flowMatches(f, pick));
    const pf = flows.filter((f) => flowMatches(f, pick));
    const agents = new Set(ef.map((f) => f.agent.key));
    const calls = ef.reduce((t, f) => t + f.m.calls, 0), allCalls = every.reduce((t, f) => t + f.m.calls, 0) || 1;
    const spend = ef.reduce((t, f) => t + f.m.costMicros, 0);
    const by = pick.col === 'provider' ? 'model' : 'provider';
    const sums = new Map<string, { v: number; ids: Set<string>; provider: Provider }>();
    for (const f of pf) {
      const k = by === 'model' ? f.model : f.provider;
      const e = sums.get(k) ?? sums.set(k, { v: 0, ids: new Set(), provider: f.m.provider }).get(k)!;
      e.v += f.w; e.ids.add(f.agent.key);
    }
    const rows = [...sums.entries()].sort((a, b) => b[1].v - a[1].v).slice(0, 6);
    const max = rows[0]?.[1].v || 1;
    // From the same flows as the agent count, so it can't exceed it.
    const inferred = pick.col === 'platform' ? new Set(ef.filter((f) => f.agent.platform.source === 'inferred').map((f) => f.agent.key)).size : 0;
    body = (
      <>
        <div>
          {kicker(col.label)}
          {title(pick.key)}
          {note(`${col.source === 'Seen by WhiteRoom' ? 'Seen on calls through WhiteRoom' : 'Told by fleet owners'}${inferred ? `. ${inferred} of ${agents.size} inferred from where the calls went (AWS Bedrock means AWS, Azure OpenAI means Microsoft).` : '.'}`)}
        </div>
        <Stats items={[{ v: String(agents.size), l: agents.size === 1 ? 'agent' : 'agents' }, { v: fmtTokens(calls), l: `calls, ${Math.round((calls / allCalls) * 100)}% of all` }, { v: fmtCost(spend), l: `spend, ${windowLabel}` }]} />
        <Bars title={by === 'model' ? 'By model' : 'By model provider'} rows={rows.map(([label, e]) => ({ label, text: metricText(metric, e.v, e.ids.size), value: e.v, max, token: PROVIDER_TOKEN[e.provider] }))} />
        <div>{clear}</div>
      </>
    );
  } else {
    const unknown = scoped.filter(notTold);
    body = (
      <>
        <div>
          {kicker(fleetLabel)}
          {title(hint?.[0] ?? 'Pick something to trace')}
          {note(hint?.[1] ?? 'Choose a box in the map to follow its agents to their models, or an agent in the table to see its setup.')}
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
