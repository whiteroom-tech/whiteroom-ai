'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { BarSeries, ChartCard, FONT_MONO, Panel, barFoot, type BarPoint, type ChartTable, type LegendItem } from '@whiteroom/ui';
import { isAuthError, listRuns } from '@/lib/whiteroom/client';
import type { RunSummary } from '@/lib/whiteroom/types';
import { counted, dayLabel, fmtCount } from '@/lib/format';
import { fmtLength, fmtStarted, runHref, standOut } from '@/lib/runs';
import { ROUTES } from '@/lib/routes';
import { DAY_RUNS_MAX, dayCovered, latestRunDay, runBars, runsOnDay, type RunDaysState } from '@/lib/agent-page';
import css from './agent-page.module.css';

/** What the page knows about the agent's recent runs: still loading, the list, failed, or not offered by this engine. */
export type RecentRunsState = { kind: 'loading' } | { kind: 'ok'; runs: RunSummary[] } | { kind: 'failed' } | { kind: 'unsupported' };

/** One day's runs, newest first. The page's own read by default; /dev/agent passes sample runs. */
export type LoadDayRuns = (day: string) => Promise<RunSummary[]>;

const HINT = 'This agent’s runs each day for the last 7 days. Pick a day to list its runs.';
const PLOT = 150;
const note = (text: React.ReactNode) => <p style={{ margin: 0, padding: '14px 20px', fontSize: 'var(--fs-sm)', color: 'var(--tx2)' }}>{text}</p>;

/** A run as one line: number, start, length, what stood out (a flag is marked ⚠ and amber, as on Audit). */
function RunRow({ r }: { r: RunSummary }) {
  const stood = standOut(r);
  return (
    <Link href={runHref(r.runId)} className="wr-agent-run">
      <span style={{ fontFamily: FONT_MONO }}>#{r.shift}</span>
      <span className="wr-agent-run__when">{fmtStarted(r.startedAt)}</span>
      <span className="wr-agent-run__len">{fmtLength(r.lengthSeconds)}</span>
      <span className={`wr-agent-run__what${stood.tone === 'flag' ? ` ${css.flag}` : ''}`} title={stood.tone === 'clean' ? undefined : stood.text}>{stood.tone === 'clean' ? '' : `${stood.tone === 'flag' ? '⚠ ' : ''}${stood.text}`}</span>
    </Link>
  );
}

/** The agent's newest runs of the last 7 days, as the page has always listed them. */
function RunList({ state }: { state: RecentRunsState }) {
  return state.kind === 'unsupported' ? note('Recent runs aren’t available yet. Runs shows this agent’s events.')
    : state.kind === 'loading' ? note('Loading…')
      : state.kind === 'failed' ? note('Couldn’t load recent runs. Reload to try again.')
        : state.runs.length === 0 ? note('No runs in the last 7 days.')
          : state.runs.map((r) => <RunRow key={r.runId} r={r} />);
}

/**
 * Agent detail › Recent runs: runs per day for the last 7 days as bars (the
 * flagged ones at the foot), and under them the runs of the picked day, the
 * latest day with runs to start with. Picking a day reuses the runs the page
 * already has when they cover it; otherwise it reads that day once. Table
 * view lists the counts, each day linking to Audit.
 *
 * The day counts are their own read: until they land, when they fail, and on
 * an engine without them, the card lists the newest runs as before (a failed
 * read says so above the list). Without list_runs it only links to Runs.
 */
export function RecentRuns({ agentId, state, days = { kind: 'unsupported' }, fleetId, authKey, onAuthError, loadDay }: {
  agentId: string;
  state: RecentRunsState;
  days?: RunDaysState;
  fleetId?: string;
  authKey?: string;
  onAuthError?: (msg: string) => void;
  loadDay?: LoadDayRuns;
}) {
  const agentQ = `agent=${encodeURIComponent(agentId)}`;
  const all = <Link href={`${ROUTES.runs}?${agentQ}`} className="wr-link">All runs &rarr;</Link>;
  const [picked, setPicked] = useState<string | null>(null);
  const total = days.kind === 'ok' ? days.days.reduce((n, d) => n + d.runs, 0) : 0;

  // The runs list alone, as before this chart: no list_runs, no run_days, or a week with no runs in the counts.
  if (state.kind === 'unsupported' || days.kind === 'unsupported' || (days.kind === 'ok' && total === 0)) {
    return <Panel title="Recent runs" bodyPadding={0} actions={all}><RunList state={state} /></Panel>;
  }
  if (days.kind !== 'ok') {
    return (
      <div className={css.runs}>
        <ChartCard title="Recent runs" hint={HINT} actions={all} state={days.kind === 'loading' ? 'loading' : 'ready'} height={PLOT + 60}>
          <p className={css.fallbackNote} role="status">Couldn’t load runs per day.</p>
          <div className={css.fallback}><div className={css.dayList}><RunList state={state} /></div></div>
        </ChartCard>
      </div>
    );
  }

  const bars = runBars(days.days, days.flaggedKnown);
  const selected = (picked && days.days.some((d) => d.day === picked) ? picked : latestRunDay(days.days))!;
  const day = days.days.find((d) => d.day === selected)!;
  const dayHref = (d: string) => `${ROUTES.runs}?${agentQ}&day=${d}`;
  const legend: LegendItem[] = [
    { label: 'Runs', token: 'chart-1', kind: 'block' },
    ...(days.flaggedKnown ? [{ label: 'Flagged', token: 'warn' as const, kind: 'block' as const }] : []),
  ];
  const table: ChartTable<BarPoint> = {
    rowKey: (b) => b.key,
    rows: bars,
    columns: [
      { key: 'day', header: 'Day', width: 'minmax(150px, 2fr)', render: (b) => <Link href={dayHref(b.key)} className="wr-link" style={{ fontSize: 'inherit' }}>{dayLabel(b.key)}</Link> },
      { key: 'runs', header: 'Runs', width: 'minmax(70px, 1fr)', numeric: true, render: (b) => fmtCount(b.value ?? 0) },
      ...(days.flaggedKnown ? [{ key: 'flagged', header: 'Flagged', width: 'minmax(80px, 1fr)', numeric: true, render: (b: BarPoint) => fmtCount(barFoot(b) ?? 0) }] : []),
    ],
  };
  return (
    <div className={css.runs}>
      <ChartCard<BarPoint> title="Recent runs" hint={HINT} legend={legend} table={table} actions={all} height={PLOT}>
        <BarSeries
          bars={bars}
          format={fmtCount}
          label={`Runs per day for ${agentId}, last 7 days. Arrow keys move between days, Enter lists a day’s runs.`}
          height={PLOT}
          token="chart-1"
          footToken="warn"
          valueName="Runs"
          footName="Flagged"
          showValues
          zeroTicks
          selectedKey={selected}
          onSelect={setPicked}
        />
        <div className={css.flush}>
          <div className={css.dayBar}>
            <span>
              {dayLabel(selected)} · {counted(day.runs, 'run')}
              {days.flaggedKnown && !!day.flagged && <> · <span className={css.flag}>⚠ {fmtCount(Math.min(day.flagged, day.runs))} flagged</span></>}
            </span>
            <Link href={dayHref(selected)} className="wr-link">This day in Audit &rarr;</Link>
          </div>
          <DayRuns key={selected} day={selected} count={day.runs} agentId={agentId} loaded={state} fleetId={fleetId} authKey={authKey} onAuthError={onAuthError} loadDay={loadDay} />
        </div>
      </ChartCard>
    </div>
  );
}

type DayState = { kind: 'loading' } | { kind: 'ok'; runs: RunSummary[] } | { kind: 'failed' };

/**
 * The picked day's runs. The page's newest runs are used when they hold every
 * run the day counted; otherwise the day is read once (at most 50 runs), and
 * a read still out when the day changes is dropped.
 */
function DayRuns({ day, count, agentId, loaded, fleetId, authKey, onAuthError, loadDay }: {
  day: string; count: number; agentId: string; loaded: RecentRunsState;
  fleetId?: string; authKey?: string; onAuthError?: (msg: string) => void; loadDay?: LoadDayRuns;
}) {
  const have = loaded.kind === 'ok' ? loaded.runs : [];
  const covered = count === 0 || dayCovered(have, day, count);
  const [read, setRead] = useState<DayState | null>(null);
  const need = !covered && loaded.kind !== 'loading';
  // The latest callbacks without re-reading when a parent re-renders with new ones: one read per pick.
  const fns = useRef({ loadDay, onAuthError });
  useEffect(() => { fns.current = { loadDay, onAuthError }; });
  useEffect(() => {
    if (!need) return;
    let live = true;
    setRead({ kind: 'loading' });
    const get: LoadDayRuns = fns.current.loadDay ?? (async (d) => {
      const res = await listRuns(fleetId ?? '', { fromDay: d, toDay: d, agentId, pageSize: DAY_RUNS_MAX }, authKey);
      if ('unsupported' in res) throw new Error('unsupported');
      return res.runs;
    });
    get(day).then(
      (runs) => { if (live) setRead({ kind: 'ok', runs }); },
      (e: unknown) => {
        if (!live) return;
        if (isAuthError(e)) { fns.current.onAuthError?.('Session expired. Please sign in again.'); return; }
        setRead({ kind: 'failed' });
      },
    );
    // A day picked since (or the page gone): this read's answer is dropped.
    return () => { live = false; };
  }, [need, day, agentId, fleetId, authKey]);

  const line = (text: React.ReactNode) => <p className={css.note}>{text}</p>;
  let body: React.ReactNode;
  if (count === 0) body = line('No runs on this day.');
  else if (covered) body = runsOnDay(have, day).map((r) => <RunRow key={r.runId} r={r} />);
  else if (read?.kind === 'ok') {
    body = (<>
      {read.runs.length === 0 ? line('No runs on this day.') : read.runs.map((r) => <RunRow key={r.runId} r={r} />)}
      {read.runs.length > 0 && read.runs.length < count && line(`Showing the newest ${read.runs.length} of ${fmtCount(count)}. This day in Audit has them all.`)}
    </>);
  } else if (read?.kind === 'failed') body = line('Couldn’t load this day’s runs. This day in Audit has them.');
  else body = line('Loading…');
  return <div className={css.dayList} aria-live="polite">{body}</div>;
}
