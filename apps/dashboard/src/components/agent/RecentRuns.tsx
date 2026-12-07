'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { BarSeries, DataTable, FONT_MONO, Hint, Legend, barFoot, type BarPoint, type Column, type LegendItem } from '@whiteroom/ui';
import { isAuthError, listRuns } from '@/lib/whiteroom/client';
import type { RunSummary } from '@/lib/whiteroom/types';
import { counted, dayLabel, fmtCount } from '@/lib/format';
import { fmtLength, fmtStarted, runHref, standOut } from '@/lib/runs';
import { ROUTES } from '@/lib/routes';
import { DAY_RUNS_MAX, dayCovered, runBars, runsOnDay, type RunDaysState } from '@/lib/agent-page';
import { TableToggle } from '@/components/agent/Disclosure';
import css from './agent-page.module.css';

/** What the page knows about the agent's recent runs: still loading, the list, failed, or not offered by this engine. */
export type RecentRunsState = { kind: 'loading' } | { kind: 'ok'; runs: RunSummary[] } | { kind: 'failed' } | { kind: 'unsupported' };

/** One day's runs, newest first. The page's own read by default; /dev/agent passes sample runs. */
export type LoadDayRuns = (day: string) => Promise<RunSummary[]>;

const HINT = 'This agent’s runs each day for the last 7 days. Pick a day to list its runs.';
const HINT_LIST = 'This agent’s newest runs in the last 7 days.';
/** The plot's height, the room for the count above each bar included. Short, so the run rows start no lower than before the chart. */
const PLOT = 76;
/** The plot with its day labels: the room kept while the day counts load, so the rows don't move when the bars arrive. */
const CHART_ROOM = PLOT + 30;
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
 * Agent detail › Recent runs: the newest runs, as the page has always listed
 * them, under a short chart of runs per day for the last 7 days (the flagged
 * ones at each bar's foot). Picking a day lists that day's runs instead;
 * picking it again, or "Newest runs", goes back. A picked day reuses the runs
 * the page already has when they cover it; otherwise it reads that day once.
 * Table view swaps the bars for the counts, each day linking to Audit; the
 * run rows stay.
 *
 * The day counts are their own read and never hold the rows back: the rows
 * show as soon as the runs are in, and the bars join them. When the counts
 * fail the card says so above the rows; on an engine without them, or in a
 * week with no runs, the card is the rows alone.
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
  const [picked, setPicked] = useState<string | null>(null);
  const [table, setTable] = useState(false);
  const ok = state.kind !== 'unsupported' && days.kind === 'ok' && days.days.some((d) => d.runs > 0) ? days : null;
  // The counts are still out: their room is kept (not for an engine without list_runs, which has none).
  const waiting = state.kind !== 'unsupported' && days.kind === 'loading';
  const bars = ok ? runBars(ok.days, ok.flaggedKnown) : [];
  const day = ok && picked ? ok.days.find((d) => d.day === picked) ?? null : null;
  const dayHref = (d: string) => `${ROUTES.runs}?${agentQ}&day=${d}`;
  const legend: LegendItem[] = [
    { label: 'Runs', token: 'chart-1', kind: 'block' },
    ...(ok?.flaggedKnown ? [{ label: '⚠ Flagged', token: 'warn' as const, kind: 'block' as const }] : []),
  ];
  const columns: Column<BarPoint>[] = [
    { key: 'day', header: 'Day', width: 'minmax(150px, 2fr)', render: (b) => <Link href={dayHref(b.key)} className="wr-link" style={{ fontSize: 'inherit' }}>{dayLabel(b.key)}</Link> },
    { key: 'runs', header: 'Runs', width: 'minmax(70px, 1fr)', numeric: true, render: (b) => fmtCount(b.value ?? 0) },
    ...(ok?.flaggedKnown ? [{ key: 'flagged', header: 'Flagged', width: 'minmax(80px, 1fr)', numeric: true, render: (b: BarPoint) => fmtCount(barFoot(b) ?? 0) }] : []),
  ];
  return (
    <section className={`wr-panel wr-chart-card ${css.runs}`} data-picked={day ? bars.findIndex((b) => b.key === day.day) : undefined}>
      <div className={`wr-chart-card__head ${css.runsHead}`}>
        <h2 className="wr-chart-card__title">Recent runs<Hint text={ok || waiting ? HINT : HINT_LIST} /></h2>
        {ok && !table && <Legend items={legend} />}
        <div className="wr-chart-card__tools">
          <Link href={`${ROUTES.runs}?${agentQ}`} className="wr-link">All runs &rarr;</Link>
          {ok && <TableToggle on={table} onToggle={() => setTable((v) => !v)} />}
        </div>
      </div>
      {waiting && <div className={css.chartWait} style={{ height: CHART_ROOM }} role="status"><span className="wr-sr-only">Loading runs per day…</span></div>}
      {/* When the runs failed too, their own line says so: one line, not two. */}
      {days.kind === 'failed' && state.kind !== 'failed' && state.kind !== 'unsupported' && <p className={css.fallbackNote} role="status">Couldn’t load runs per day.</p>}
      {ok && (table ? (
        <div className={css.daysTable}><DataTable<BarPoint> caption="Runs per day" columns={columns} rows={bars} rowKey={(b) => b.key} rowHeight={40} /></div>
      ) : (
        <div className={css.chart}>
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
            selectedKey={day?.day}
            // Picking the picked day again goes back to the newest runs.
            onSelect={(k) => setPicked((was) => (was === k ? null : k))}
          />
        </div>
      ))}
      <div className={css.list}>
        {ok && day ? (<>
          <div className={css.dayBar}>
            <span>
              {dayLabel(day.day)} · {counted(day.runs, 'run')}
              {ok.flaggedKnown && !!day.flagged && <> · <span className={css.flag}>⚠ {fmtCount(Math.min(day.flagged, day.runs))} flagged</span></>}
            </span>
            <span className={css.dayLinks}>
              <button type="button" className={`wr-link ${css.linkBtn}`} onClick={() => setPicked(null)}>Newest runs</button>
              <Link href={dayHref(day.day)} className="wr-link">This day in Audit &rarr;</Link>
            </span>
          </div>
          <DayRuns key={day.day} day={day.day} count={day.runs} agentId={agentId} loaded={state} fleetId={fleetId} authKey={authKey} onAuthError={onAuthError} loadDay={loadDay} />
        </>) : <RunList state={state} />}
      </div>
    </section>
  );
}

type DayState = { kind: 'loading' } | { kind: 'ok'; runs: RunSummary[] } | { kind: 'failed' };

/**
 * The picked day's runs. The page's newest runs are used when they hold every
 * run the day counted; otherwise the day is read once (at most 50 runs), again
 * when the day's count changes, and a read still out when the day changes is
 * dropped.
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
    // A re-read (the day's count changed) keeps the rows on screen until the new ones land.
    setRead((was) => (was?.kind === 'ok' ? was : { kind: 'loading' }));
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
  }, [need, day, count, agentId, fleetId, authKey]);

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
