'use client';

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { BarSeries, Button, ChartCard, barFoot, type BarPoint, type ChartTable, type LegendItem } from '@whiteroom/ui';
import type { RunDayCount } from '@/lib/whiteroom/types';
import { counted, fmtCount } from '@/lib/format';
import { runDayLabel } from '@/lib/runs';
import { centreBar, dayBars, EARLIER, FLAGGED, IN_RANGE, RULE_MARK, tickIndexes } from './strip';
import css from './runs.module.css';

/**
 * Runs per day: a chart card with 30 of the viewer's days, one bar each, at
 * true heights against the busiest day (its count sits top left). Bars for
 * the days listed below are in the first chart colour, earlier days neutral,
 * and the picked day is ringed. Flagged runs show as an amber segment at the
 * foot of a bar, and a dot marks days with rule activity, when the engine
 * counts them. Picking a bar shows that day; picking it again goes back.
 * ‹ › page the chart 30 days at a time. Table view lists the same counts.
 */
export function DayStrip({ days, selected, inRange, onPick, title, legend, flaggedKnown, onEarlier, onLater, note, pending = false }: {
  days: RunDayCount[];
  selected: string | null;
  inRange: (day: string) => boolean;
  onPick: (day: string | null) => void;
  /** "Runs per day · last 30 days". */
  title: string;
  /** "Last 7 days · 60 runs · select a day to see its hours". */
  legend: string;
  /** The engine sent per-day flagged counts: the amber segment and its key show. */
  flaggedKnown: boolean;
  /** Pages the chart 30 days back; absent when the plan keeps nothing earlier. */
  onEarlier?: () => void;
  /** Pages the chart 30 days on; absent when it already ends today. */
  onLater?: () => void;
  /** In place of the bars: the counts for these days couldn't be loaded. The header (and ‹ ›) stays. */
  note?: string;
  /** The counts for these days haven't loaded yet: the days stay, with no bars and no counts. */
  pending?: boolean;
}) {
  const max = Math.max(0, ...days.map((d) => d.runs));
  const busiest = days.reduce<RunDayCount | null>((b, d) => (!b || d.runs > b.runs ? d : b), null);
  // The engine counts rule activity per day (engine PR 298): a dot above those days, as on the hour chart.
  const ruleKnown = days.some((d) => d.ruleActivity !== undefined);
  // Built on every render (30 small objects): relative labels ("Today · …") then always follow the viewer's day.
  const bars = dayBars(days, { flaggedKnown, inRange, pending, now: Date.now() });
  const keys: LegendItem[] = [
    { label: legend, token: IN_RANGE, kind: 'block' },
    ...(bars.some((b) => b.token === EARLIER) ? [{ label: 'Earlier', token: EARLIER, kind: 'block' as const }] : []),
    ...(flaggedKnown ? [{ label: 'Flagged', token: FLAGGED, kind: 'block' as const }] : []),
    ...(ruleKnown ? [{ label: 'Rule activity', token: RULE_MARK, kind: 'dot' as const }] : []),
  ];
  // The same rows as the bars: what the chart draws and its hover reads.
  const table: ChartTable<BarPoint> = {
    rowKey: (b) => b.key,
    rows: bars,
    columns: [
      { key: 'day', header: 'Day', width: 'minmax(160px, 2fr)', render: (b) => b.label },
      { key: 'runs', header: 'Runs', width: 'minmax(70px, 1fr)', numeric: true, render: (b) => (b.value == null ? '—' : fmtCount(b.value)) },
      ...(flaggedKnown ? [{ key: 'flagged', header: 'Flagged', width: 'minmax(80px, 1fr)', numeric: true, render: (b: BarPoint) => { const f = barFoot(b); return f == null ? '—' : fmtCount(f); } }] : []),
      ...(ruleKnown ? [{ key: 'rules', header: 'Rule activity', width: 'minmax(120px, 1fr)', render: (b: BarPoint) => (b.marks?.length ? 'Yes' : '—') }] : []),
    ],
  };
  return (
    <div className={`${css.card} ${css.days}`}>
      <ChartCard<BarPoint>
        title={<span id="runs-per-day" tabIndex={-1} className={css.title}>{title}</span>}
        name={title}
        legend={keys}
        table={table}
        state={note ? 'error' : 'ready'}
        errorText={note}
        height={DAY_PLOT}
        actions={(
          <span className={css.paging}>
            {/* aria-disabled, not disabled: a button that turns off as it's used keeps focus. */}
            <Button variant="ghost" size={28} aria-label="Earlier 30 days" title="Earlier 30 days" aria-disabled={!onEarlier} onClick={() => onEarlier?.()}>&lsaquo;</Button>
            <Button variant="ghost" size={28} aria-label="Later 30 days" title="Later 30 days" aria-disabled={!onLater} onClick={() => onLater?.()}>&rsaquo;</Button>
          </span>
        )}
      >
        <DayBars
          bars={bars}
          selected={selected}
          pending={pending}
          label={`Runs per day${busiest && max > 0 ? `. Busiest day ${runDayLabel(busiest.day, Date.now(), false)} with ${counted(max, 'run')}.` : ''}`}
          onPick={onPick}
        />
      </ChartCard>
    </div>
  );
}

/** The bars' height, as before the shared chart: the table below keeps its place on the page. */
const DAY_PLOT = 72;

/**
 * The bars themselves. ChartCard mounts this each time the chart shows (first load, after the
 * "couldn't load" note, and coming back from Table view), so where a phone's sideways scroll
 * opens is decided here: a newly shown chart opens on the picked day, else the newest; picking a
 * day centres it; un-picking, or a poll's re-render, leaves the strip where the person put it.
 */
function DayBars({ bars, selected, pending, label, onPick }: {
  bars: BarPoint[];
  selected: string | null;
  pending: boolean;
  label: string;
  onPick: (day: string | null) => void;
}) {
  const first = bars[0]?.key;
  const wrap = useRef<HTMLDivElement>(null);
  const shownWindow = useRef<string | undefined>(undefined);
  useEffect(() => {
    const el = wrap.current?.querySelector<HTMLElement>('.wr-bars__scroll');
    if (!el || el.scrollWidth <= el.clientWidth) return;
    const i = selected ? bars.findIndex((b) => b.key === selected) : -1;
    const newWindow = shownWindow.current !== first;
    shownWindow.current = first;
    if (i < 0 && !newWindow) return;
    if (i < 0) el.scrollLeft = el.scrollWidth;
    else centreBar(el, i, bars.length);
    // Only when the window or the pick changes, never on a poll's re-render, so scrolling back isn't undone.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [first, selected, bars.length]);
  // Day labels a week apart, fewer where they would overlap (a phone, a larger text size): every two weeks, then
  // only the first and last day, then only the last. Checked against the labels as drawn, again on any resize.
  const [spread, setSpread] = useState(0);
  const [resized, setResized] = useState(0);
  const ticks = useMemo(() => spreadTicks(bars.length, spread), [bars.length, spread]);
  useLayoutEffect(() => {
    if (spread < SPREADS.length - 1 && labelsOverlap(wrap.current)) setSpread(spread + 1);
  }, [spread, ticks, resized]);
  useEffect(() => {
    const el = wrap.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    let size = '';
    const ro = new ResizeObserver(([e]) => {
      const next = `${Math.round(e.contentRect.width)}x${Math.round(e.contentRect.height)}`;
      if (size && next !== size) { setSpread(0); setResized((x) => x + 1); }
      size = next;
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return (
    <div ref={wrap}>
      <BarSeries
        bars={bars}
        // No busiest count while the counts load: a 0 there would be a number nobody has read yet.
        format={pending ? noCount : fmtCount}
        label={label}
        height={DAY_PLOT}
        token={IN_RANGE}
        footToken={FLAGGED}
        valueName="Runs"
        footName="Flagged"
        markNames={{ [RULE_MARK]: 'Rule activity' }}
        ticks={ticks}
        selectedKey={selected ?? undefined}
        onSelect={(day) => onPick(day === selected ? null : day)}
      />
    </div>
  );
}

/** Days between labels, widest last: 0 means only the first and last day, -1 only the last. */
const SPREADS = [7, 14, 0, -1];

function spreadTicks(n: number, spread: number): number[] {
  const every = SPREADS[spread] ?? 7;
  if (n <= 0) return [];
  if (every === -1) return [n - 1];
  return every === 0 ? [...new Set([0, n - 1])] : tickIndexes(n, every);
}

/** Two of the day labels under the bars touch or overlap (8px apart at least). Labels not laid out (hidden) don't. */
function labelsOverlap(root: HTMLElement | null): boolean {
  const spans = [...(root?.querySelectorAll<HTMLElement>('.wr-chart__x > span') ?? [])].map((x) => x.getBoundingClientRect());
  if (spans.some((r) => r.width === 0)) return false;
  return spans.some((r, i) => i > 0 && r.left < spans[i - 1].right + 8);
}

// A non-breaking space, so the count's line keeps its height where it has one (touch).
const noCount = () => '\u00a0';
