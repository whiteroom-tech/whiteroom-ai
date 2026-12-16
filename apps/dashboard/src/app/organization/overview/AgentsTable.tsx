'use client';

import { useState } from 'react';
import { DataTable, MeterBar, pageOf, Pager, Panel, SegmentedControl, type Column } from '@whiteroom/ui';
import { fmtCost, fmtCount } from '@/lib/format';
import { groupKeyOf, GROUP_BY_LABEL, lastCallText, riskGroupOf, type GroupBy, type OverviewAgent, type Quick, type SortKey } from '@/lib/org-overview';
import { groupsOf } from '@/lib/org-field';
import { Disclosure } from '@/components/agent/Disclosure';
import { ProviderDot, SourceTag } from './bits';

const QUICK: Array<[Quick, string]> = [['all', 'All'], ['none', 'Not told yet'], ['inferred', 'Inferred'], ['multi', 'More than one model'], ['high', 'High risk']];
const PER = 10;

/** The agent table (spec §3.2.7): every agent, 10 a page, quick filters, search and sort. */
export function AgentsTable({ title, rows, quick, onQuick, q, onSearch, sort, dir, onSort, page, onPage, selected, onOpen, now, grouping, row }: {
  title: string;
  rows: OverviewAgent[];
  quick: Quick;
  onQuick: (q: Quick) => void;
  q: string;
  onSearch: (q: string) => void;
  sort: SortKey;
  dir: 1 | -1;
  onSort: (k: SortKey) => void;
  page: number;
  onPage: (p: number) => void;
  selected: string | null;
  onOpen: (key: string) => void;
  now: number;
  /** Group by (agent field spec §3.4), shared with the field; absent: today's flat table. */
  grouping?: { by: GroupBy | 'none'; onBy: (g: GroupBy | 'none') => void; fleetOrder: readonly string[]; nameOf: (fleetId: string) => string };
  /** A closed row (the collapsed view): its line says how many, the filters and search sit inside it. */
  row?: { open: boolean; onToggle: () => void };
}) {
  const shown = pageOf(rows, page, PER);
  const head = (k: SortKey, label: string) => (
    <button type="button" onClick={() => onSort(k)} aria-label={`Sort by ${label.toLowerCase()}`} style={{ background: 'none', border: 0, padding: 0, color: 'inherit', font: 'inherit', cursor: 'pointer' }}>
      {label}{sort === k ? (dir > 0 ? ' ↑' : ' ↓') : ''}
    </button>
  );
  const tagged = (value: string, source: Parameters<typeof SourceTag>[0]['source']) => (
    <span style={{ display: 'inline-flex', gap: 6, alignItems: 'center', flexWrap: 'wrap', color: source === 'none' ? 'var(--warn)' : 'var(--tx)' }}>
      {value} <SourceTag source={source} />
    </span>
  );
  const columns: Column<OverviewAgent>[] = [
    { key: 'name', header: head('name', 'Agent'), width: 'minmax(150px,1.4fr)', render: (a) => <span className="wr-org-mono" style={{ fontWeight: 600, overflowWrap: 'anywhere' }}>{a.name}</span> },
    { key: 'fleet', header: 'Fleet', width: 'minmax(110px,1fr)', render: (a) => <span className="wr-org-mono" style={{ color: 'var(--tx2)', overflowWrap: 'anywhere' }}>{a.fleetId}</span> },
    { key: 'runs', header: 'Agent runs on', width: 'minmax(120px,1fr)', render: (a) => tagged(a.runsOn.value, a.runsOn.source) },
    { key: 'platform', header: 'Platform', width: 'minmax(120px,1fr)', render: (a) => tagged(a.platform.value, a.platform.source) },
    { key: 'served', header: 'Model served from', width: 'minmax(130px,1.1fr)', render: (a) => (a.models[0] ? tagged(a.models[0].servedFrom, a.models[0].servedTag) : <span style={{ color: 'var(--tx3)' }}>—</span>) },
    {
      key: 'models', header: 'Models, share of calls', width: 'minmax(170px,1.5fr)',
      render: (a) => a.models.length === 0 ? <span style={{ color: 'var(--tx3)' }}>No calls</span> : (
        <span style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          {a.models.slice(0, 3).map((m) => (
            <span key={`${m.provider}|${m.model}`} title={m.provider} style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}>
              <ProviderDot provider={m.provider} />
              <span className="wr-org-mono" style={{ fontSize: 'var(--fs-sm)', overflowWrap: 'anywhere' }}>{m.model}</span>
              {a.models.length > 1 && <span style={{ color: 'var(--tx2)', fontSize: 'var(--fs-sm)' }}>{Math.round(m.share * 100)}%</span>}
            </span>
          ))}
          {a.models.length > 3 && <span style={{ color: 'var(--tx3)', fontSize: 'var(--fs-sm)' }}>and {a.models.length - 3} more</span>}
        </span>
      ),
    },
    { key: 'calls', header: head('calls', 'Calls'), width: '80px', numeric: true, render: (a) => fmtCount(a.calls) },
    { key: 'spend', header: head('spend', 'Spend'), width: '90px', numeric: true, render: (a) => fmtCost(a.costMicros) },
    { key: 'last', header: head('last', 'Last call'), width: '100px', render: (a) => <span style={{ color: 'var(--tx2)', whiteSpace: 'nowrap' }}>{lastCallText(a.lastCallHour, now)}</span> },
  ];

  const actions = (
        <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
          <div role="group" aria-label="Show" className="wr-org-chips">
            {QUICK.map(([v, label]) => (
              <button key={v} type="button" className="wr-org-chip" aria-pressed={quick === v} onClick={() => onQuick(v)}>{label}</button>
            ))}
          </div>
          <input type="search" className="wr-input" aria-label="Find an agent or model" placeholder="Find an agent or model" value={q} onChange={(e) => onSearch(e.target.value)} style={{ width: 210 }} />
        </div>
  );
  const body = <>
      {grouping && (
        <div style={{ padding: '12px 16px 4px' }}>
          <SegmentedControl<GroupBy | 'none'> label="Group the table by" size={34} value={grouping.by} onChange={grouping.onBy}
            options={[{ value: 'none', label: 'No grouping' }, ...(Object.keys(GROUP_BY_LABEL) as GroupBy[]).map((g) => ({ value: g, label: GROUP_BY_LABEL[g] }))]} />
        </div>
      )}
      {grouping && grouping.by !== 'none' && rows.length > 0 ? (
        <GroupedRows rows={rows} by={grouping.by} now={now} fleetOrder={grouping.fleetOrder} nameOf={grouping.nameOf} columns={columns} selected={selected} onOpen={onOpen} />
      ) : (
        <>
          <div style={{ overflowX: 'auto' }}>
            <div style={{ minWidth: 1080 }}>
              <DataTable
                caption="Agents"
                columns={columns}
                rows={shown.rows}
                rowKey={(a) => a.key}
                onOpen={(a) => onOpen(a.key)}
                selectedKey={selected ?? undefined}
                rowHeight={64}
                empty={<span style={{ color: 'var(--tx2)' }}>No agents match. Clear the search or filters.</span>}
              />
            </div>
          </div>
          {rows.length > PER && <Pager page={page} total={rows.length} per={PER} onPage={onPage} label="Agents" one="agent" anchorId="org-agents" />}
        </>
      )}
  </>;
  if (row) {
    const high = rows.filter((a) => riskGroupOf(a, now) === 'high').length;
    // A quick filter or a search narrows the count: the line says so, so it never reads as every agent.
    const filtered = [quick !== 'all' && ` · ${QUICK.find(([v]) => v === quick)?.[1]}`, q.trim() && ` · matching “${q.trim()}”`].filter(Boolean).join('');
    return (
      <div id="org-agents">
        <Disclosure id="org-agents-row" title={title} tone={high > 0 ? 'bad' : undefined} open={row.open} onToggle={row.onToggle} flush keepMounted={false}
          summary={`${rows.length} ${rows.length === 1 ? 'agent' : 'agents'}${high > 0 ? ` · ${high} high risk` : ''}${filtered}`}>
          <div style={{ padding: '12px 16px 0' }}>{actions}</div>
          {body}
        </Disclosure>
      </div>
    );
  }
  return (
    <Panel id="org-agents" title={title} count={rows.length} bodyPadding={0} actions={actions}>
      {body}
    </Panel>
  );
}

/** The table grouped (agent field spec §3.4): a header row per group, the first open, each group paged on its own. */
function GroupedRows({ rows, by, now, fleetOrder, nameOf, columns, selected, onOpen }: {
  rows: OverviewAgent[];
  by: GroupBy;
  now: number;
  fleetOrder: readonly string[];
  nameOf: (fleetId: string) => string;
  columns: Column<OverviewAgent>[];
  selected: string | null;
  onOpen: (key: string) => void;
}) {
  const [opened, setOpened] = useState<{ by: string; keys: Set<string> } | null>(null);
  const [pages, setPages] = useState<Record<string, number>>({});
  // The groups in the field's order; within each, the table's own sort.
  const order = groupsOf(rows, by, now, fleetOrder, nameOf);
  const buckets = new Map<string, OverviewAgent[]>(order.map((g) => [g.key, []]));
  for (const a of rows) buckets.get(groupKeyOf(a, by, now))!.push(a);
  // The groups the viewer opened, while one of them is still shown; else the first (so a narrowed table never shows all closed).
  const saved = opened && opened.by === by && (opened.keys.size === 0 || order.some((g) => opened.keys.has(g.key))) ? opened.keys : null;
  const open = saved ?? new Set([order[0].key]);
  const totalSpend = rows.reduce((t, a) => t + a.costMicros, 0) || 1;
  const toggle = (k: string) => { const next = new Set(open); if (next.has(k)) next.delete(k); else next.add(k); setOpened({ by, keys: next }); };
  return <>{order.map((g) => {
    const list = buckets.get(g.key)!;
    const isOpen = open.has(g.key);
    const spend = list.reduce((t, a) => t + a.costMicros, 0);
    const high = list.filter((a) => riskGroupOf(a, now) === 'high').length;
    const gaps = list.filter((a) => riskGroupOf(a, now) === 'gap' || riskGroupOf(a, now) === 'unrated').length;
    const pg = Math.min(pages[`${by}|${g.key}`] ?? 0, Math.max(0, Math.ceil(list.length / PER) - 1));
    const anchor = `org-agents-${by}-${order.indexOf(g)}`;
    return (
      <div key={`${by}|${g.key}`} id={anchor}>
        <button type="button" className="wr-org-grp" aria-expanded={isOpen} onClick={() => toggle(g.key)}>
          <span style={{ display: 'flex', gap: 10, alignItems: 'center', minWidth: 0 }}>
            <span aria-hidden style={{ color: 'var(--tx3)', width: 12 }}>{isOpen ? '▾' : '▸'}</span>
            <span className={by === 'fleet' ? 'wr-org-mono' : undefined} style={{ fontWeight: 600, overflowWrap: 'anywhere' }}>{g.label}</span>
          </span>
          <span style={{ color: 'var(--tx2)', fontSize: 'var(--fs-sm)' }}>{list.length} {list.length === 1 ? 'agent' : 'agents'}</span>
          <span style={{ fontVariantNumeric: 'tabular-nums' }}>{fmtCount(list.reduce((t, a) => t + a.calls, 0))} calls</span>
          <span style={{ fontVariantNumeric: 'tabular-nums', fontWeight: 600 }}>{fmtCost(spend)}</span>
          <span><MeterBar value={spend} max={totalSpend} token="chart-1" label={`${g.label}: share of spend`} format={() => `${Math.round((spend / totalSpend) * 100)}%`} interactive={false} /></span>
          <span style={{ fontSize: 'var(--fs-sm)', display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            {high > 0 && <span style={{ color: 'var(--bad)' }}>{high} high risk</span>}
            {gaps > 0 && <span style={{ color: 'var(--warn)' }}>{gaps} with a gap</span>}
          </span>
        </button>
        {isOpen && (
          <>
            <div style={{ overflowX: 'auto' }}>
              <div style={{ minWidth: 1080 }}>
                <DataTable caption={`Agents: ${g.label}`} columns={columns} rows={pageOf(list, pg, PER).rows} rowKey={(a) => a.key}
                  onOpen={(a) => onOpen(a.key)} selectedKey={selected ?? undefined} rowHeight={64} empty={null} />
              </div>
            </div>
            {list.length > PER && <Pager page={pg} total={list.length} per={PER} onPage={(n) => setPages((p) => ({ ...p, [`${by}|${g.key}`]: n }))} label={`Agents in ${g.label}`} one="agent" anchorId={anchor} />}
          </>
        )}
      </div>
    );
  })}</>;
}
