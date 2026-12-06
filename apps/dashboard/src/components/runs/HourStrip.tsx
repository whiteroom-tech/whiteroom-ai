'use client';

import { useEffect, useMemo, useRef } from 'react';
import { BarSeries, Button, ChartCard, type BarPoint, type ChartTable, type LegendItem } from '@whiteroom/ui';
import type { RunHourCount } from '@/lib/whiteroom/types';
import { fmtCount } from '@/lib/format';
import { hourLabel } from '@/lib/runs';
import { centreBar, hourBars, HOUR_TICKS, IN_RANGE, RULE_MARK } from './strip';
import css from './runs.module.css';

/**
 * A picked day's runs per hour: a chart card with 24 bars, each hour's count
 * above its bar and a dot on hours with rule activity (when the engine counts
 * it). Picking a bar lists that hour's runs; picking it again, or All hours,
 * goes back to the whole day. Back to 30 days drops the day. Table view lists
 * the same counts.
 */
export function HourStrip({ dayName, hours, selected, onPick, onBack }: {
  dayName: string;
  hours: RunHourCount[];
  selected: number | null;
  /** Absent when the engine can't list one hour's runs: the bars then only show counts. */
  onPick?: (hour: number | null) => void;
  onBack: () => void;
}) {
  const ruleKnown = hours.some((h) => h.ruleActivity !== undefined);
  const busiest = hours.reduce<RunHourCount | null>((b, h) => (h.runs > 0 && (!b || h.runs > b.runs) ? h : b), null)?.hour ?? null;
  const hasRuns = busiest !== null;
  const bars = useMemo(() => hourBars(hours), [hours]);
  const keys: LegendItem[] = [
    { label: `Runs started that hour${onPick ? ' · select an hour to see its runs' : ''}`, token: IN_RANGE, kind: 'block' },
    ...(ruleKnown ? [{ label: 'Hour with rule activity', token: RULE_MARK, kind: 'dot' as const }] : []),
  ];
  const table: ChartTable<BarPoint> = {
    rowKey: (b) => b.key,
    rows: bars,
    columns: [
      { key: 'hour', header: 'Hour', width: 'minmax(100px, 2fr)', render: (b) => b.label },
      { key: 'runs', header: 'Runs', width: 'minmax(70px, 1fr)', numeric: true, render: (b) => fmtCount(b.value ?? 0) },
      ...(ruleKnown ? [{ key: 'rules', header: 'Rule activity', width: 'minmax(120px, 1fr)', render: (b: BarPoint) => (b.marks?.length ? 'Yes' : '—') }] : []),
    ],
  };
  const title = `${dayName} by hour`;
  // An hour with no runs has nothing to list, so picking it does nothing (unless it's the picked one: that un-picks it).
  const pick = onPick && ((key: string) => {
    const h = Number(key);
    if (h === selected) onPick(null);
    else if (bars[h]?.value) onPick(h);
  });
  return (
    <div className={`${css.card} ${css.hours}`}>
      <ChartCard<BarPoint>
        title={<span id="runs-by-hour" tabIndex={-1} className={css.title}>{title}</span>}
        name={title}
        legend={keys}
        table={table}
        state={hasRuns ? 'ready' : 'empty'}
        emptyText="No runs that day."
        height={HOUR_PLOT}
        actions={(
          <>
            {selected !== null && onPick && (
              <>
                <span className={css.note}>Showing {hourLabel(selected)}–{hourLabel((selected + 1) % 24)}</span>
                <Button size={32} onClick={() => { onPick(null); requestAnimationFrame(() => document.getElementById('runs-by-hour')?.focus()); }}>All hours</Button>
              </>
            )}
            <Button size={32} onClick={onBack}>Back to 30 days</Button>
          </>
        )}
      >
        <HourBars bars={bars} dayName={dayName} busiest={busiest} selected={selected} onPick={pick || undefined} />
      </ChartCard>
    </div>
  );
}

/** The plot's height, counts included: the card stays as tall as before the shared chart. */
const HOUR_PLOT = 94;

/**
 * The bars themselves. ChartCard mounts this each time the chart shows (a day with runs, and
 * coming back from Table view), so a phone's sideways scroll opens on the busiest hour once per
 * showing and per day: a poll that changes the busiest hour never pulls the person away.
 */
function HourBars({ bars, dayName, busiest, selected, onPick }: {
  bars: BarPoint[];
  dayName: string;
  busiest: number | null;
  selected: number | null;
  onPick?: (key: string) => void;
}) {
  const wrap = useRef<HTMLDivElement>(null);
  const positionedFor = useRef<string | null>(null);
  useEffect(() => {
    const el = wrap.current?.querySelector<HTMLElement>('.wr-bars__scroll');
    if (!el || positionedFor.current === dayName || busiest === null || el.scrollWidth <= el.clientWidth) return;
    centreBar(el, busiest, 24);
    positionedFor.current = dayName;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dayName, busiest !== null]);
  return (
    <div ref={wrap}>
      <BarSeries
        bars={bars}
        format={fmtCount}
        label={`Runs per hour on ${dayName}`}
        height={HOUR_PLOT}
        token={IN_RANGE}
        valueName="Runs"
        markNames={{ [RULE_MARK]: 'Hour with rule activity' }}
        showValues
        ticks={HOUR_TICKS}
        selectedKey={selected === null ? undefined : String(selected)}
        onSelect={onPick}
      />
    </div>
  );
}
