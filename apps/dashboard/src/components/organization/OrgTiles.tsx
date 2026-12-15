'use client';

import { Fragment } from 'react';
import { SplitBar, type ChartToken, type PartPattern } from '@whiteroom/ui';
import { FigureTile, figureStyles, type FigureTable } from '@/components/citadel/FigureTile';
import type { OrgDetail, OrgFleetRow } from '@/lib/organizations';
import type { Department } from '@/lib/org-departments';
import { fmtCost, fmtCount, fmtTokens } from '@/lib/format';
import { uniqueFleets } from './OrgPanels';

// The People and fleets tab's five tiles (org console restyle, Phase 1): the
// totals the tab already read (members, fleets and their usage, departments),
// in Controls' tile look. Nothing is read here.

type Part = { label: string; value: number; token: ChartToken; pattern?: PartPattern };
type Row = { key: string; name: string; value: string };

const SERIES: ChartToken[] = ['chart-1', 'chart-2', 'chart-3', 'chart-4', 'chart-5'];
const NO_DEPARTMENT = 'No department';
const UNREACHABLE = 'Couldn’t reach the engine';

const tableOf = (first: string, second: string, parts: Part[], fmt: (v: number) => string): FigureTable<Row> => ({
  columns: [
    { key: 'name', header: first, width: 'minmax(120px,1fr)', render: (r: Row) => r.name },
    { key: 'value', header: second, width: '96px', numeric: true, render: (r: Row) => r.value },
  ],
  rows: parts.map((p, i) => ({ key: String(i), name: p.label, value: fmt(p.value) })),
  rowKey: (r: Row) => r.key,
});

/** Counts by department, departments in their own order, "No department" last as a dashed part. */
function byDepartment(departments: Department[], of: (d: Department) => number, none: number): Part[] {
  const parts: Part[] = departments.map((d, i) => ({ label: d.name, value: of(d), token: SERIES[i % SERIES.length] }));
  if (none > 0) parts.push({ label: NO_DEPARTMENT, value: none, token: 'chart-track', pattern: 'dashed' });
  return parts.filter((p) => p.value > 0);
}

/** A total per fleet, largest first: the top four in colour, the rest as one grey part. */
function byFleet(fleets: OrgFleetRow[], of: (f: OrgFleetRow) => number): Part[] {
  const totals = new Map<string, number>();
  for (const f of fleets) totals.set(f.fleetId, (totals.get(f.fleetId) ?? 0) + of(f));
  const sorted = [...totals].filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]);
  const parts: Part[] = sorted.slice(0, 4).map(([id, v], i) => ({ label: id, value: v, token: SERIES[i] }));
  const rest = sorted.slice(4).reduce((n, [, v]) => n + v, 0);
  if (rest > 0) parts.push({ label: `${sorted.length - 4} more ${sorted.length - 4 === 1 ? 'fleet' : 'fleets'}`, value: rest, token: 'chart-neutral' });
  return parts;
}

/** Agent statuses in reading order: working and paused first, idle last; anything else between. */
const STATUS_ORDER = (s: string) => (s === 'working' ? 0 : s === 'paused' ? 1 : s === 'idle' ? 3 : 2);
const STATUS_PAINT = (s: string): Pick<Part, 'token' | 'pattern'> =>
  s === 'working' ? { token: 'ok' } : s === 'paused' ? { token: 'warn' } : s === 'idle' ? { token: 'chart-track', pattern: 'dashed' } : { token: 'chart-neutral' };

/** Caption words with each count in bold: "11 working · 1 paused". */
const counted = (parts: Part[]) => parts.map((p, i) => (
  <Fragment key={p.label}>{i > 0 && ' · '}<span style={{ whiteSpace: 'nowrap' }}><b>{fmtCount(p.value)}</b> {p.label.toLowerCase()}</span></Fragment>
));

export function OrgTiles({ org, departments = null, department = null }: {
  org: OrgDetail;
  /** The org's departments (WR_ORG_DEPARTMENTS, owners and admins): the People and Fleets bars. */
  departments?: Department[] | null;
  /** A department's manager: the tiles cover that department, People and Fleets with no bar. */
  department?: string | null;
}) {
  const active = org.members.filter((m) => m.status === 'active');
  const invited = org.members.length - active.length;
  const fleets = org.fleets ?? [];
  const live = org.usageWindowDays !== null;
  const days = org.usageWindowDays ?? 7;
  const fleetIds = new Set(fleets.map((f) => f.fleetId));
  const owners = new Set(fleets.map((f) => f.ownerUserId)).size;

  // People and Fleets by department: only for the whole org, and only with departments on.
  const split = !department && departments ? departments : null;
  const activeIds = new Set(active.map((m) => m.userId));
  const placed = new Set(split?.flatMap((d) => d.people.map((p) => p.userId)) ?? []);
  const peopleParts = split ? byDepartment(split, (d) => d.people.filter((p) => activeIds.has(p.userId)).length, active.filter((m) => !placed.has(m.userId)).length) : [];
  const fleetsOf = (people: Set<string>) => new Set(fleets.filter((f) => people.has(f.ownerUserId)).map((f) => f.fleetId)).size;
  const fleetParts = split ? byDepartment(split, (d) => fleetsOf(new Set(d.people.map((p) => p.userId))), new Set(fleets.filter((f) => !placed.has(f.ownerUserId)).map((f) => f.fleetId)).size) : [];

  const agents = uniqueFleets(fleets).reduce((n, f) => n + (f.agentCount ?? 0), 0);
  const statuses = new Map<string, number>();
  for (const f of uniqueFleets(fleets)) for (const [s, n] of Object.entries(f.byStatus ?? {})) statuses.set(s, (statuses.get(s) ?? 0) + n);
  const statusParts: Part[] = [...statuses].filter(([, n]) => n > 0).sort((a, b) => STATUS_ORDER(a[0]) - STATUS_ORDER(b[0]))
    .map(([s, n]) => ({ label: s[0].toUpperCase() + s.slice(1).replace(/_/g, ' '), value: n, ...STATUS_PAINT(s) }));
  const calls = uniqueFleets(fleets).reduce((n, f) => n + (f.spend?.calls ?? 0), 0);
  const cost = uniqueFleets(fleets).reduce((n, f) => n + (f.spend?.costMicros ?? 0), 0);
  const callParts = byFleet(uniqueFleets(fleets), (f) => f.spend?.calls ?? 0);
  const costParts = byFleet(uniqueFleets(fleets), (f) => f.spend?.costMicros ?? 0);

  const peopleWords = [
    ...(invited ? [<Fragment key="i"><b>{fmtCount(invited)}</b> invited</Fragment>] : []),
    ...(split ? [`${split.length} ${split.length === 1 ? 'department' : 'departments'}`] : []),
  ];
  const peopleCaption = department ? `in ${department}`
    : peopleWords.length ? peopleWords.flatMap((x, i) => (i ? [' · ', x] : [x])) : 'None invited';

  return (
    <section aria-label="Totals" className="wr-org-strip">
      <FigureTile title="People" table={peopleParts.length ? tableOf('Department', 'People', peopleParts, fmtCount) : undefined}>
        <p className={figureStyles.num}>{fmtCount(active.length)}</p>
        {peopleParts.length > 0 && <SplitBar label="People by department" height={10} parts={peopleParts} />}
        <p className={figureStyles.cap}>{peopleCaption}</p>
      </FigureTile>
      <FigureTile title="Fleets" table={fleetParts.length ? tableOf('Department', 'Fleets', fleetParts, fmtCount) : undefined}>
        <p className={figureStyles.num}>{fmtCount(fleetIds.size)}</p>
        {fleetParts.length > 0 && <SplitBar label="Fleets by department" height={10} parts={fleetParts} />}
        <p className={figureStyles.cap}>owned by {fmtCount(owners)} {owners === 1 ? 'person' : 'people'}</p>
      </FigureTile>
      <FigureTile title="Agents, now" table={live && statusParts.length ? tableOf('Status', 'Agents', statusParts, fmtCount) : undefined}>
        <p className={figureStyles.num}>{live ? fmtCount(agents) : '—'}</p>
        {live && statusParts.length > 0 && <SplitBar label="Agents by status" height={10} parts={statusParts} />}
        <p className={figureStyles.cap}>{!live ? UNREACHABLE : statusParts.length ? counted(statusParts) : 'across all fleets'}</p>
      </FigureTile>
      <FigureTile title={`Calls, last ${days} days`} table={live && callParts.length ? tableOf('Fleet', 'Calls', callParts, fmtTokens) : undefined}>
        <p className={figureStyles.num}>{live ? fmtTokens(calls) : '—'}</p>
        {live && callParts.length > 0 && <SplitBar label="Calls by fleet" height={10} parts={callParts} format={fmtTokens} />}
        <p className={figureStyles.cap}>{!live ? UNREACHABLE : callParts.length ? `Most: ${callParts[0].label} · ${fmtTokens(callParts[0].value)}` : `None in the last ${days} days`}</p>
      </FigureTile>
      <FigureTile title={`Spend, last ${days} days`} table={live && costParts.length ? tableOf('Fleet', 'Spend', costParts, fmtCost) : undefined}>
        <p className={figureStyles.num}>{live ? fmtCost(cost) : '—'}</p>
        {live && costParts.length > 0 && <SplitBar label="Spend by fleet" height={10} parts={costParts} format={fmtCost} />}
        <p className={figureStyles.cap}>{live ? 'at list prices, est.' : UNREACHABLE}</p>
      </FigureTile>
    </section>
  );
}
