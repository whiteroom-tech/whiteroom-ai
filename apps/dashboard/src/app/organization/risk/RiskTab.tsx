'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { Button, DataTable, Panel, StatCard, StatusPill, type Column, type PillTone } from '@whiteroom/ui';
import { counted } from '@/lib/format';
import { tabHref } from '@/lib/org-console';
import type { OrgWindow } from '@/lib/org-window';
import type { OrgFleetRow } from '@/lib/organizations';
import { gapOf, untested90, type OverviewAgent } from '@/lib/org-overview';
import { rated } from '@/lib/org-scope';
import {
  LEVEL_LABEL, LEVELS, levelOf, pickShow, regulationRows, RISK_SHOW, riskGrid, riskList, riskTiles, testedText,
  type Level, type RiskPick, type RiskShow,
} from '@/lib/org-risk';
import { Disclosure } from '@/components/agent/Disclosure';
import { AlertTile, FleetChips, ScopeBanners, useOrgClock, useOrgScope, WINDOW_LABEL, type OrgTabData } from '../shared';

const PER = 10;
const LEVEL_TONE: Record<Level, PillTone> = { high: 'bad', medium: 'warn', low: 'ok', none: 'muted' };
/** The heat grid's fill: the level's own colour, stronger with more agents. */
const LEVEL_VAR: Record<Level, string> = { high: 'var(--bad)', medium: 'var(--warn)', low: 'var(--ok)', none: 'var(--tx3)' };

/** The org console's Risk and compliance tab (spec §3.4), from the register and the packs each fleet has on. */
export function RiskTab({ data, orgFleets, windowDays, show: initialShow }: {
  data: OrgTabData;
  orgFleets: OrgFleetRow[];
  windowDays: OrgWindow;
  /** `?show=`: which agents the list opens on. */
  show?: string | null;
}) {
  const { now } = useOrgClock(data.asOf);
  const { down, fleetIds, nameOf, capped, all } = useOrgScope(data, orgFleets);
  const [fleet, setFleet] = useState<string | null>(data.fleet);
  const [pick, setPick] = useState<RiskPick>(null);
  const [show, setShow] = useState<RiskShow>(pickShow(initialShow));
  const [more, setMore] = useState(false);
  // The collapsed view: the grid opens by itself while any agent is high risk; Regulations starts closed. By hand wins.
  const [gridChosen, setGridChosen] = useState<boolean | null>(null);
  const [regsOpen, setRegsOpen] = useState(false);

  const scoped = useMemo(() => (fleet ? all.filter((a) => a.fleetId === fleet) : all), [all, fleet]);
  // Counted as the tiles, grid and list count: named agents that aren't retired.
  const ratedAll = useMemo(() => rated(all), [all]);
  const perFleet = useMemo(() => {
    const n = new Map<string, number>();
    for (const a of ratedAll) n.set(a.fleetId, (n.get(a.fleetId) ?? 0) + 1);
    return n;
  }, [ratedAll]);
  const cols = useMemo(() => (fleet ? [fleet] : fleetIds.filter((id) => !down.has(id))), [fleet, fleetIds, down]);
  const t = useMemo(() => riskTiles(scoped, now), [scoped, now]);
  const grid = useMemo(() => riskGrid(scoped, cols), [scoped, cols]);
  const maxCell = Math.max(1, ...[...grid.values()].flatMap((r) => LEVELS.map((l) => r[l])));
  const regs = useMemo(() => regulationRows(scoped, data.fleets, now), [scoped, data.fleets, now]);
  const list = useMemo(() => riskList(scoped, pick, show, now), [scoped, pick, show, now]);
  const shownCount = fleet ? perFleet.get(fleet) ?? 0 : ratedAll.length;
  const shown = more ? list : list.slice(0, PER);
  const toList = () => document.getElementById('org-risk-list')?.scrollIntoView({ behavior: 'smooth' });
  const choose = (next: { pick?: RiskPick; show?: RiskShow }) => {
    if ('pick' in next) setPick(next.pick ?? null);
    if (next.show) setShow(next.show);
    setMore(false);
  };

  const gridOpen = gridChosen ?? t.high > 0;
  const levelCounts = LEVELS.map((l) => [l, [...grid.values()].reduce((n, r) => n + r[l], 0)] as const);
  const gridLine = levelCounts.filter(([, n]) => n > 0).map(([l, n]) => `${n} ${LEVEL_LABEL[l].toLowerCase()}`).join(' · ') || 'No agents rated';
  const regGaps = regs.reduce((n, r) => n + r.gaps, 0);
  const regsLine = regs.length === 0 ? 'None yet' : `${counted(regs.length, 'regulation')} ${regs.length === 1 ? 'applies' : 'apply'} · ${regGaps ? counted(regGaps, 'gap') : 'no gaps'}`;

  const regName = pick?.kind === 'regulation' ? regs.find((r) => r.id === pick.id)?.name ?? pick.id : null;
  const base = pick?.kind === 'cell' ? `${LEVEL_LABEL[pick.level]} risk in ${nameOf(pick.fleetId)}`
    : pick?.kind === 'level' ? `${LEVEL_LABEL[pick.level]} agents${fleet ? ` in ${nameOf(fleet)}` : ''}`
    : regName ? `Agents under ${regName}` : fleet ? `Agents in ${nameOf(fleet)}` : 'Agents';
  const title = show === 'gaps' ? `${base} with a gap` : show === 'high' && !(pick?.kind === 'cell' || pick?.kind === 'level') ? `${base}: high risk` : base;

  const columns: Column<OverviewAgent>[] = [
    {
      key: 'agent', header: 'Agent', width: 'minmax(150px,1.4fr)',
      render: (a) => (
        <Link href={tabHref('overview', windowDays, { fleet: a.fleetId, agent: a.agentId! })} className="wr-org-mono" style={{ color: 'var(--brand)', fontWeight: 600, overflowWrap: 'anywhere', textDecoration: 'none' }}>
          {a.name}
        </Link>
      ),
    },
    { key: 'fleet', header: 'Fleet', width: 'minmax(110px,1fr)', render: (a) => <span style={{ color: 'var(--tx2)', overflowWrap: 'anywhere' }}>{nameOf(a.fleetId)}</span> },
    { key: 'risk', header: 'Risk', width: '120px', render: (a) => <StatusPill label={LEVEL_LABEL[levelOf(a)]} tone={LEVEL_TONE[levelOf(a)]} /> },
    { key: 'role', header: 'Its part in decisions', width: 'minmax(120px,1fr)', render: (a) => <span style={{ color: a.decisionRole ? 'var(--tx2)' : 'var(--tx3)' }}>{a.decisionRole ?? 'Not told'}</span> },
    {
      key: 'tested', header: 'Last tested', width: '120px',
      render: (a) => <span style={{ color: a.risk !== 'low' && untested90(a, now) ? 'var(--warn)' : 'var(--tx2)', whiteSpace: 'nowrap' }}>{testedText(a.lastTestedOn, now)}</span>,
    },
    { key: 'evidence', header: 'Evidence', width: '100px', render: (a) => <span style={{ color: !a.evidenceCount && a.risk !== 'low' ? 'var(--warn)' : 'var(--tx2)' }}>{a.evidenceCount ? 'On file' : 'None'}</span> },
    { key: 'gap', header: 'Gap', width: 'minmax(150px,1.2fr)', render: (a) => { const g = gapOf(a, now); return <span style={{ color: g ? 'var(--warn)' : 'var(--tx3)' }}>{g ?? 'None'}</span>; } },
  ];

  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 16 }}>
      <p style={{ margin: 0, color: 'var(--tx2)', fontSize: 'var(--fs-md)' }}>
        {counted(shownCount, 'agent')} in {counted(cols.filter((f) => !down.has(f)).length, 'fleet')} · {regs.length ? `${counted(regs.length, 'regulation')} ${regs.length === 1 ? 'applies' : 'apply'}` : 'no regulation applies yet'} · register entries, plus agents that called in the {WINDOW_LABEL[windowDays]}
      </p>

      <ScopeBanners unavailable={data.unavailable.length} capped={capped} nameOf={nameOf} />

      <section aria-label="Totals" className="wr-org-strip wr-org-strip--4">
        <Tile label="High risk" value={String(t.high)} sub={t.high ? `${t.highStale} not tested in 90 days` : 'none rated high'} onClick={() => { choose({ pick: null, show: 'high' }); toList(); }} />
        <Tile label="Not rated" value={String(t.notRated)} sub="no risk rating yet" alert={t.notRated > 0} onClick={() => { choose({ pick: { kind: 'level', level: 'none' }, show: 'all' }); toList(); }} />
        <StatCard variant="card" label="Evidence on file" value={t.evidencePct === null ? '—' : `${t.evidencePct}%`} sub="of high-risk agents" />
        <Tile label="Gaps" value={String(t.gaps)} sub={t.gaps ? `${t.gapsRegulated} where a regulation applies` : 'every agent is on record'} alert={t.gaps > 0} onClick={() => { choose({ pick: null, show: 'gaps' }); toList(); }} />
      </section>

      {fleetIds.length > 1 && (
        <FleetChips fleetIds={fleetIds} fleet={fleet} onFleet={(f) => { setFleet(f); choose({ pick: null }); }} nameOf={nameOf} down={down}
          count={(f) => perFleet.get(f) ?? 0} total={ratedAll.length} />
      )}

      <>
        <Disclosure id="org-risk-grid" title="Risk rating by fleet" summary={`${gridLine} · from agent registers`} tone={t.high > 0 ? 'bad' : undefined}
          open={gridOpen} onToggle={() => setGridChosen(!gridOpen)} keepMounted={false}>
          <div style={{ overflowX: 'auto' }}>
            <table className="wr-org-heat">
              <caption className="wr-sr-only">Agents by fleet and risk rating. Pick a cell to list them.</caption>
              <thead>
                <tr><th scope="col"><span className="wr-sr-only">Fleet</span></th>{LEVELS.map((l) => <th key={l} scope="col">{LEVEL_LABEL[l]}</th>)}</tr>
              </thead>
              <tbody>
                {cols.map((f) => down.has(f) ? (
                  <tr key={f}>
                    <th scope="row" title={nameOf(f)}>{nameOf(f)}</th>
                    <td colSpan={LEVELS.length} style={{ color: 'var(--tx3)', fontSize: 'var(--fs-sm)' }}>Not available right now</td>
                  </tr>
                ) : (
                  <tr key={f}>
                    <th scope="row" title={nameOf(f)}>{nameOf(f)}</th>
                    {LEVELS.map((l) => {
                      const n = grid.get(f)?.[l] ?? 0;
                      const on = pick?.kind === 'cell' && pick.fleetId === f && pick.level === l;
                      return (
                        <td key={l}>
                          <button type="button" className="wr-org-heat__cell" aria-pressed={on} disabled={!n}
                            aria-label={`${nameOf(f)}, ${LEVEL_LABEL[l]}: ${n}`}
                            style={n ? { background: `color-mix(in srgb, ${LEVEL_VAR[l]} ${Math.round(12 + (40 * n) / maxCell)}%, transparent)` } : undefined}
                            onClick={() => { choose({ pick: on ? null : { kind: 'cell', fleetId: f, level: l }, show: 'all' }); if (!on) toList(); }}>
                            {n || '·'}
                          </button>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Disclosure>

        <Disclosure id="org-risk-regs" title="Regulations that apply" summary={regsLine} tone={regGaps > 0 ? 'warn' : undefined}
          open={regsOpen} onToggle={() => setRegsOpen((v) => !v)} keepMounted={false}>
          <p style={{ margin: '0 0 8px', fontSize: 'var(--fs-sm)', color: 'var(--tx3)' }}>By agent, from each fleet</p>
          {regs.length === 0 ? (
            <p style={{ margin: 0, fontSize: 'var(--fs-md)', color: 'var(--tx2)' }}>No fleet here has an industry pack on, so no regulation applies yet.</p>
          ) : regs.map((r) => {
            const on = pick?.kind === 'regulation' && pick.id === r.id;
            return (
              <button key={r.id} type="button" className="wr-org-row wr-org-row--pair" aria-pressed={on}
                onClick={() => { choose({ pick: on ? null : { kind: 'regulation', id: r.id } }); if (!on) toList(); }}>
                <span style={{ minWidth: 0 }}>
                  <span style={{ display: 'block', fontWeight: 500 }}>{r.name}</span>
                  <span style={{ display: 'block', fontSize: 'var(--fs-sm)', color: 'var(--tx3)', overflowWrap: 'anywhere' }}>{counted(r.agents, 'agent')} in {r.fleets.map(nameOf).join(', ')}</span>
                </span>
                <StatusPill label={r.gaps ? counted(r.gaps, 'gap') : 'No gaps'} tone={r.gaps ? 'warn' : 'ok'} />
              </button>
            );
          })}
        </Disclosure>
      </>

      <Panel
        id="org-risk-list"
        title={title}
        count={list.length}
        bodyPadding={0}
        actions={
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            {pick && <button type="button" className="wr-org-chip" onClick={() => choose({ pick: null })}>Clear pick</button>}
            <div role="group" aria-label="Show" className="wr-org-chips">
              {RISK_SHOW.map(([v, label]) => (
                <button key={v} type="button" className="wr-org-chip" aria-pressed={show === v} onClick={() => choose({ show: v })}>{label}</button>
              ))}
            </div>
          </div>
        }
      >
        <div style={{ overflowX: 'auto' }}>
          <div style={{ minWidth: 900 }}>
            <DataTable
              caption="Agents by risk"
              columns={columns}
              rows={shown}
              rowKey={(a) => a.key}
              rowHeight={44}
              empty={<span style={{ color: 'var(--tx2)' }}>{show === 'gaps' && !pick ? 'No gaps.' : 'No agents match. Pick another cell or filter.'}</span>}
            />
          </div>
        </div>
        {list.length > PER && (
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, padding: '10px 18px', flexWrap: 'wrap', fontSize: 'var(--fs-sm)', color: 'var(--tx3)' }}>
            <span>Showing {shown.length} of {list.length}</span>
            <Button variant="secondary" size={36} onClick={() => setMore(!more)}>{more ? 'Show fewer' : `Show all ${list.length}`}</Button>
          </div>
        )}
      </Panel>

      <p style={{ margin: 0, fontSize: 'var(--fs-sm)', color: 'var(--tx3)', lineHeight: 1.55, maxWidth: '80ch' }}>
        Risk rating, part in decisions, tests and evidence come from each agent&apos;s register. A gap is an agent with no risk rating, or a high or medium risk agent with no test in 90 days or no evidence on file. Which regulations apply comes from each fleet&apos;s Risk and compliance page.
      </p>
    </div>
  );
}

function Tile({ label, value, sub, alert = false, onClick }: { label: string; value: string; sub: string; alert?: boolean; onClick: () => void }) {
  if (alert) return <AlertTile label={label} value={value} sub={sub} action="Show these agents" onClick={onClick} />;
  return (
    <button type="button" className="wr-org-tilebtn" onClick={onClick} aria-label={`${label}: ${value}. Show these agents`}>
      <StatCard variant="card" label={label} value={value} sub={sub} />
    </button>
  );
}
