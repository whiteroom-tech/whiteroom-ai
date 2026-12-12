'use client';

import { DataTable, pageOf, Pager, Panel, type Column } from '@whiteroom/ui';
import { fmtCost, fmtCount } from '@/lib/format';
import { lastCallText, type OverviewAgent, type Quick, type SortKey } from '@/lib/org-overview';
import { providerColor, SourceTag } from './bits';

const QUICK: Array<[Quick, string]> = [['all', 'All'], ['none', 'Not told yet'], ['inferred', 'Inferred'], ['multi', 'More than one model'], ['high', 'High risk']];
const PER = 10;

/** The agent table (spec §3.2.7): every agent, 10 a page, quick filters, search and sort. */
export function AgentsTable({ title, rows, quick, onQuick, q, onSearch, sort, dir, onSort, page, onPage, selected, onOpen, now }: {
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
              <span aria-hidden="true" className="wr-org-dot" style={{ width: 8, height: 8, background: providerColor(m.provider) }} />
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

  return (
    <Panel
      id="org-agents"
      title={title}
      count={rows.length}
      bodyPadding={0}
      actions={
        <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
          <div role="group" aria-label="Show" className="wr-org-chips">
            {QUICK.map(([v, label]) => (
              <button key={v} type="button" className="wr-org-chip" aria-pressed={quick === v} onClick={() => onQuick(v)}>{label}</button>
            ))}
          </div>
          <input type="search" className="wr-input" aria-label="Find an agent or model" placeholder="Find an agent or model" value={q} onChange={(e) => onSearch(e.target.value)} style={{ width: 210 }} />
        </div>
      }
    >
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
    </Panel>
  );
}
