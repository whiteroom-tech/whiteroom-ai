'use client';

import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Button, Legend, SegmentedControl, SplitBar, StatCard, Tag, type TagTone } from '@whiteroom/ui';
import { counted, fmtCount } from '@/lib/format';
import { Disclosure } from '@/components/agent/Disclosure';
import { tabHref } from '@/lib/org-console';
import type { OrgWindow } from '@/lib/org-window';
import type { OrgFleetRow } from '@/lib/organizations';
import type { GovMode, LiveFleet } from '@/lib/org-snapshot';
import { AGENT_KEY, caughtBy, cellOf, controlRows, controlTotals, offWhereRegulated, regulatedFleets, type ControlRow } from '@/lib/org-controls';
import { MODE_LABEL as RULE_MODE_LABEL, NOTIFY } from '@/lib/vocab';
import { departmentRulesByFleet, orgTypesIn, type BaselineData } from '@/lib/org-baseline-card-view';
import { OrgBaselineCard, type BaselineActions } from './OrgBaseline';
import { AlertTile, FleetChips, openInFleet, ScopeBanners, useOrgScope, WINDOW_LABEL, type OrgTabData } from '../shared';

/** Enforce really stops calls (filled); Alert only lets them through and alerts; Watch only flags; Off is quiet. As the fleet's Controls page tags them. */
const MODE_TONE: Record<GovMode, TagTone> = { enforce: 'block', alert: 'warn', watch: 'brand', off: 'muted' };
const MODE_LABEL: Record<GovMode, string> = { ...RULE_MODE_LABEL, alert: NOTIFY.tag };
const MODE_TEXT: Record<GovMode, string> = {
  enforce: 'Enforced: matching calls are stopped or changed.',
  alert: 'Alert only: matching calls go through, and the fleet is alerted.',
  watch: 'Watching: matching calls are flagged, not stopped.',
  off: 'Off in this fleet.',
};

type CellPick = { fleetId: string; row: string } | null;

/** The org console's Controls tab (spec §3.3): each control in each fleet, read only. */
export function ControlsTab({ data, orgFleets, windowDays, viewerId, consoleMode, activeFleet, baseline = null, baselineActions }: {
  data: OrgTabData;
  orgFleets: OrgFleetRow[];
  windowDays: OrgWindow;
  viewerId: string;
  consoleMode: boolean;
  /** The fleet open in this browser (useOpenFleet): undefined until known. */
  activeFleet: string | null | undefined;
  /** WR_ORG_BASELINE on, an owner or admin: the Org baseline card above the tab, and Org tags in the grid. Null: the tab as before. */
  baseline?: BaselineData | null;
  /** Previews and tests only: stand-ins for the server actions. */
  baselineActions?: BaselineActions;
}) {
  const router = useRouter();
  const { down, fleetIds, meta, byId, nameOf, all } = useOrgScope(data, orgFleets);
  const [fleet, setFleet] = useState<string | null>(data.fleet);
  const [pick, setPick] = useState<CellPick>(null);
  // The grid starts closed, so the tab opens on its totals; picking a gap from the tile opens it.
  const [gridOpen, setGridOpen] = useState(false);
  // What the controls caught: a closed row (the collapsed view); its line says the totals.
  const [caughtOpen, setCaughtOpen] = useState(false);

  const cols = fleet ? [fleet] : fleetIds;
  const liveCols = cols.map((id) => byId.get(id)).filter((f): f is LiveFleet => Boolean(f?.exists));
  const rows = useMemo(() => controlRows(data.fleets), [data.fleets]);
  const scoped = useMemo(() => (fleet ? all.filter((a) => a.fleetId === fleet) : all), [all, fleet]);
  const regulated = regulatedFleets(all);
  const gaps = offWhereRegulated(liveCols, scoped);
  const t = controlTotals(liveCols, rows);
  // Controls on in at least one fleet shown: the closed grid's summary.
  const onRows = rows.filter((r) => liveCols.some((f) => cellOf(f, r).mode !== 'off')).length;
  const winLabel = WINDOW_LABEL[windowDays];
  const answered = cols.filter((id) => !down.has(id)).length;

  const picked = pick ? byId.get(pick.fleetId) : undefined;
  const pickedRow = pick ? rows.find((r) => r.key === pick.row) : undefined;
  const choose = (f: string | null) => { setFleet(f); setPick(null); };
  const sideRef = useRef<HTMLDivElement>(null);
  // Each pick bumps this, so a second press of the same thing (grid open, nothing picked) still scrolls.
  const [scrollTick, setScrollTick] = useState(0);
  const pickCell = (p: CellPick) => {
    setPick(p);
    setGridOpen(true);
    setScrollTick((n) => n + 1);
  };
  // After the grid is open: brings the panel into view where it's below the grid (narrow screens); 'nearest' leaves it be when it's already on screen.
  useEffect(() => {
    if (scrollTick === 0) return;
    sideRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' });
  }, [scrollTick]);

  // Grid cells holding an org rule (the engine's orgRules), by fleet: their Org tag.
  // A failed read has no rules: no Org tags, never a guess.
  const orgIn = useMemo(() => new Map(baseline && !baseline.failed ? data.fleets.map((f) => [f.fleetId, orgTypesIn(f, baseline.rules)]) : []), [baseline, data.fleets]);
  const hasOrg = (fleetId: string, row: ControlRow) => row.types.some((t) => orgIn.get(fleetId)?.has(t));
  // Cells holding a department's rule (WR_ORG_DEPARTMENTS on): the department's name as their tag (department managers MVP §5.6).
  const deptIn = useMemo(() => {
    if (!baseline?.departmentsOn || baseline.failed) return new Map<string, { name: string; types: Set<string> }>();
    const rules = departmentRulesByFleet(baseline);
    const names = new Map((baseline.departments ?? []).map((d) => [d.id, d.name]));
    return new Map(data.fleets.flatMap((f) => (rules.has(f.fleetId) ? [[f.fleetId, { name: names.get(baseline.fleetDepartment![f.fleetId])!, types: orgTypesIn(f, rules.get(f.fleetId)!) }]] : [])));
  }, [baseline, data.fleets]);
  const deptOf = (fleetId: string, row: ControlRow) => { const d = deptIn.get(fleetId); return d && row.types.some((t) => d.types.has(t)) ? d.name : null; };

  const caught = rows.filter((r) => r.key !== AGENT_KEY).map((r) => ({ r, c: caughtBy(liveCols, r) }));
  // Bars are blocked and flagged only: trimmed and routed calls aren't caught, and would swamp the scale.
  const caughtMax = Math.max(1, ...caught.map(({ c }) => (c.blocked ?? 0) + (c.flagged ?? 0)));

  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 16 }}>
      {baseline && (
        <OrgBaselineCard data={baseline} fleets={data.fleets} fleetIds={orgFleets.map((f) => f.fleetId)} windowDays={windowDays} actions={baselineActions} />
      )}
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'flex-end', justifyContent: 'space-between', gap: '12px 24px' }}>
        <p style={{ margin: 0, color: 'var(--tx2)', fontSize: 'var(--fs-md)' }}>
          {counted(answered, 'fleet')} · {counted(rows.length, 'control')} · {winLabel}
        </p>
        <SegmentedControl<string> label="Time window" size={34} value={String(windowDays)}
          options={[{ value: '1', label: '24 hours' }, { value: '7', label: '7 days' }, { value: '30', label: '30 days' }]}
          onChange={(v) => router.push(tabHref('controls', Number(v) as OrgWindow, fleet ? { fleet } : {}))} />
      </div>

      <ScopeBanners unavailable={data.unavailable.length} capped={[]} nameOf={nameOf} />

      <section aria-label="Totals" className="wr-org-strip wr-org-strip--4">
        <StatCard variant="card" label="Controls on" value={String(t.enforced + t.alerting + t.watching)} sub={[`${t.enforced} enforced`, t.alerting > 0 && `${t.alerting} alert only`, `${t.watching} watching`].filter(Boolean).join(' · ')} />
        <StatCard variant="card" label="Calls blocked" value={fmtCount(t.blocked)} sub="blocked, paused or stopped" />
        <StatCard variant="card" label="Calls flagged" value={fmtCount(t.flagged)} sub="by any control" />
        {gaps.length > 0 ? (
          <AlertTile label="Off where a regulation applies" value={String(gaps.length)} sub="Show them" action="Lists them beside the grid" onClick={() => pickCell(null)} />
        ) : (
          <StatCard variant="card" label="Off where a regulation applies" value="0" sub="none off" />
        )}
      </section>

      {fleetIds.length > 1 && (
        <FleetChips fleetIds={fleetIds} fleet={fleet} onFleet={choose} nameOf={nameOf} down={down} />
      )}

      <Disclosure
        id="org-controls-grid"
        title="Each control, in each fleet"
        summary={liveCols.length === 0 ? 'Couldn’t load controls' : `${onRows} of ${counted(rows.length, 'control')} on`}
        tone={liveCols.length === 0 ? 'warn' : undefined}
        open={gridOpen}
        onToggle={() => setGridOpen((v) => !v)}
        flush
        actions={gridOpen ? <span className="wr-org-modekey"><Tag tone="block">Enforce</Tag> stops <Tag tone="warn">{NOTIFY.tag}</Tag> alerts <Tag tone="brand">Watch</Tag> flags only <Tag tone="muted">Off</Tag>{[...orgIn.values()].some((t) => t.size > 0) && <> <Tag tone="org">Org</Tag> includes an org rule</>}{[...deptIn.values()].some((d) => d.types.size > 0) && <>; a department’s name, one of its rules</>}</span> : null}
      >
      <div className="wr-org-cols">
          <div style={{ overflowX: 'auto' }}>
            <table className="wr-org-grid" style={{ minWidth: 220 + cols.length * 150 }}>
              <caption className="wr-sr-only">Each control&apos;s mode in each fleet. Pick a cell to see what it caught.</caption>
              <thead>
                <tr>
                  <th scope="col">Control</th>
                  {cols.map((id) => <th key={id} scope="col" title={nameOf(id)}>{nameOf(id)}</th>)}
                </tr>
              </thead>
              <tbody>
                {rows.map((r, i) => (
                  <Fragment key={r.key}>
                    {(i === 0 || rows[i - 1].category !== r.category) && (
                      <tr className="wr-org-grid__group"><th scope="colgroup" colSpan={cols.length + 1}>{r.category}</th></tr>
                    )}
                    <tr>
                      <th scope="row">
                        {r.label}
                        <div className="wr-org-grid__sub">On in {liveCols.filter((f) => cellOf(f, r).mode !== 'off').length} of {liveCols.length}</div>
                      </th>
                      {cols.map((id) => {
                        const f = byId.get(id);
                        if (!f?.exists) return <td key={id}><span style={{ color: 'var(--tx3)', fontSize: 'var(--fs-sm)' }}>Not available</span></td>;
                        const c = cellOf(f, r);
                        const on = pick?.fleetId === id && pick.row === r.key;
                        const org = hasOrg(id, r);
                        const dept = deptOf(id, r);
                        const note = c.mode === 'off' ? (r.core && regulated.has(id) ? 'regulated' : '') : c.rules === null ? '' : counted(c.rules, 'rule');
                        return (
                          <td key={id}>
                            <button type="button" className="wr-org-cell" aria-pressed={on}
                              aria-label={`${r.label} in ${nameOf(id)}: ${MODE_LABEL[c.mode]}${org ? ', includes an org rule' : ''}${dept ? `, includes a ${dept} rule` : ''}${note ? `, ${note}` : ''}`}
                              onClick={() => pickCell(on ? null : { fleetId: id, row: r.key })}>
                              {org || dept
                                ? <span className="wr-orgb-celltags"><Tag tone={MODE_TONE[c.mode]}>{MODE_LABEL[c.mode]}</Tag>{org && <Tag tone="org">Org</Tag>}{dept && <Tag tone="brand">{dept}</Tag>}</span>
                                : <Tag tone={MODE_TONE[c.mode]}>{MODE_LABEL[c.mode]}</Tag>}
                              {note && <span style={{ fontSize: 'var(--fs-sm)', color: note === 'regulated' ? 'var(--warn)' : 'var(--tx3)' }}>{note}</span>}
                            </button>
                          </td>
                        );
                      })}
                    </tr>
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>

        <div id="org-ctl-side" className="wr-org-ctl-side">
          <div ref={sideRef} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          {picked?.exists && pickedRow ? (
            <CellDetail
              fleet={picked} row={pickedRow} label={nameOf(picked.fleetId)} owner={meta.get(picked.fleetId)?.ownerEmail ?? null} winLabel={winLabel}
              open={openInFleet({ meta, viewerId, consoleMode, activeFleet, nameOf }, picked.fleetId, '/controls', 'Change it')}
              onClear={() => setPick(null)} org={hasOrg(picked.fleetId, pickedRow)}
            />
          ) : (
            <>
              <div>
                <div style={{ fontSize: 'var(--fs-sm)', color: 'var(--tx3)' }}>{fleet ? `Fleet ${nameOf(fleet)}` : 'Whole organization'}</div>
                <h2 style={{ margin: '2px 0 0', fontSize: 'var(--fs-xl)', fontWeight: 600 }}>Pick a cell to see it</h2>
                <p style={{ margin: '4px 0 0', fontSize: 'var(--fs-md)', color: 'var(--tx2)', lineHeight: 1.45 }}>Each cell is one control in one fleet. Enforce stops matching calls; Alert only lets them through and alerts; Watch only flags them.</p>
              </div>
              {gaps.length > 0 ? (
                <div style={{ display: 'flex', flexDirection: 'column' }}>
                  <div style={{ fontSize: 'var(--fs-md)', fontWeight: 600, color: 'var(--warn)', marginBottom: 4 }}>Off where a regulation applies</div>
                  {gaps.map((g) => (
                    <button key={`${g.fleetId}|${g.row.key}`} type="button" className="wr-org-row wr-org-row--pair" onClick={() => setPick({ fleetId: g.fleetId, row: g.row.key })}>
                      <span>{g.row.label}</span>
                      <span style={{ fontSize: 'var(--fs-sm)', color: 'var(--tx2)', textAlign: 'right' }}>{nameOf(g.fleetId)}</span>
                    </button>
                  ))}
                </div>
              ) : (
                <p style={{ margin: 0, fontSize: 'var(--fs-md)', color: 'var(--tx2)' }}>No core control is off in a fleet where a regulation applies.</p>
              )}
            </>
          )}
          </div>
        </div>
      </div>
      </Disclosure>

      <Disclosure id="org-controls-caught" title="What the controls caught" open={caughtOpen} onToggle={() => setCaughtOpen((v) => !v)} keepMounted={false}
        summary={controlsCaughtLine(caught, winLabel)}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {caught.map(({ r, c }) => {
            const parts = [
              { label: 'Blocked', value: c.blocked ?? 0, token: 'ok' as const },
              { label: 'Flagged', value: c.flagged ?? 0, token: 'chart-1' as const },
            ];
            return (
              <div key={r.key}>
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, fontSize: 'var(--fs-md)', flexWrap: 'wrap' }}>
                  <span>{r.label}</span>
                  <span style={{ color: 'var(--tx2)', fontVariantNumeric: 'tabular-nums' }}>
                    {fmtCount(c.blocked ?? 0)} blocked · {fmtCount(c.flagged ?? 0)} flagged{(c.changed ?? 0) > 0 ? ` · ${fmtCount(c.changed ?? 0)} ${r.key === 'model_route' ? 'routed' : 'trimmed'}` : ''}
                  </span>
                </div>
                <div style={{ marginTop: 5 }}>
                  <SplitBar parts={parts} total={caughtMax} height={8} label={`What ${r.label} caught`} format={fmtCount} tabStop={false} />
                </div>
              </div>
            );
          })}
          <Legend items={[{ label: 'Blocked', token: 'ok' }, { label: 'Flagged', token: 'chart-1' }]} />
          {rows.some((r) => r.key === AGENT_KEY) && (
            <p style={{ margin: 0, fontSize: 'var(--fs-sm)', color: 'var(--tx3)' }}>One key per agent shows its mode only: the calls it refuses aren&apos;t counted here.</p>
          )}
        </div>
      </Disclosure>

      <p style={{ margin: 0, fontSize: 'var(--fs-sm)', color: 'var(--tx3)', maxWidth: '80ch' }}>
        {baseline
          ? <>Org rules are changed in Org baseline above. Each fleet&apos;s own rules are changed on that fleet&apos;s Controls page.</>
          : <>Read only. Each fleet&apos;s owner sets its controls on that fleet&apos;s Controls page.</>}
      </p>
    </div>
  );
}

/** What the controls caught, in one line: "12 blocked · 40 flagged · most by Spend cap · last 7 days". */
export function controlsCaughtLine(caught: Array<{ r: Pick<ControlRow, 'label'>; c: { blocked?: number | null; flagged?: number | null } }>, winLabel: string): string {
  const blocked = caught.reduce((n, { c }) => n + (c.blocked ?? 0), 0);
  const flagged = caught.reduce((n, { c }) => n + (c.flagged ?? 0), 0);
  const top = [...caught].sort((a, b) => ((b.c.blocked ?? 0) + (b.c.flagged ?? 0)) - ((a.c.blocked ?? 0) + (a.c.flagged ?? 0)))[0];
  const most = top && (top.c.blocked ?? 0) + (top.c.flagged ?? 0) > 0 ? ` · most by ${top.r.label}` : '';
  return `${fmtCount(blocked)} blocked · ${fmtCount(flagged)} flagged${most} · ${winLabel}`;
}

function CellDetail({ fleet, row, label, owner, winLabel, open, onClear, org = false }: {
  fleet: LiveFleet;
  row: ControlRow;
  label: string;
  owner: string | null;
  winLabel: string;
  open: ReturnType<typeof openInFleet>;
  onClear: () => void;
  /** The cell includes an org baseline rule. */
  org?: boolean;
}) {
  const c = cellOf(fleet, row);
  const stats: Array<[string, string]> = c.rules === null
    ? []
    : [
        [String(c.rules), c.rules === 1 ? 'rule' : 'rules'],
        [fmtCount(c.blocked ?? 0), 'blocked'],
        [fmtCount(c.flagged ?? 0), 'flagged'],
        ...((c.changed ?? 0) > 0 ? [[fmtCount(c.changed ?? 0), row.key === 'model_route' ? 'routed' : 'trimmed'] as [string, string]] : []),
      ];
  return (
    <>
      <div>
        <div style={{ fontSize: 'var(--fs-sm)', color: 'var(--tx3)', overflowWrap: 'anywhere' }}>{[label, owner].filter(Boolean).join(' · ')}</div>
        <h2 style={{ margin: '2px 0 0', fontSize: 'var(--fs-xl)', fontWeight: 600 }}>{row.label}: {MODE_LABEL[c.mode]}</h2>
        <p style={{ margin: '4px 0 0', fontSize: 'var(--fs-md)', color: 'var(--tx2)', lineHeight: 1.45 }}>
          {row.summary} {MODE_TEXT[c.mode]}
          {row.key === AGENT_KEY && c.mode !== 'off' ? ' The calls it refuses aren’t counted with the other controls.' : ''}
        </p>
      </div>
      {org && <p style={{ margin: 0, fontSize: 'var(--fs-md)', color: 'var(--chart-3)' }}>Set by the org. Change it in Org baseline.</p>}
      {stats.length > 0 && (
        <div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(5.5em, 1fr))', gap: 10 }}>
            {stats.map(([v, l]) => (
              <div key={l}>
                <div style={{ fontSize: 'var(--fs-xl)', fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>{v}</div>
                <div style={{ fontSize: 'var(--fs-sm)', color: 'var(--tx2)' }}>{l}</div>
              </div>
            ))}
          </div>
          <div style={{ fontSize: 'var(--fs-sm)', color: 'var(--tx3)', marginTop: 6 }}>{winLabel}</div>
        </div>
      )}
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
        {open && ('href' in open
          ? <a href={open.href} className="wr-btn wr-btn--primary wr-btn--h36" style={{ textDecoration: 'none' }}>Change it in the fleet</a>
          : <span style={{ fontSize: 'var(--fs-sm)', color: 'var(--tx2)' }}>{open.note}</span>)}
        <Button variant="secondary" size={36} onClick={onClear}>Clear selection</Button>
      </div>
    </>
  );
}
