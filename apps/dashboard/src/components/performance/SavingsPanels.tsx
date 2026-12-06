'use client';

import { useId, useState } from 'react';
import { ChartCard, GapArea, MarkKey, SplitBar, type LegendItem } from '@whiteroom/ui';
import type { DaySavings, RouteSaved } from '@/lib/analytics-metrics';
import { dayLabel, fmtCost, fmtEnergy, fmtTokens, partialMark } from '@/lib/format';
import { fewerTokens, inRange, tokenTotals } from '@/lib/performance-overview';
import { Disclosure } from '@/app/(citadel)/performance/_components/primitives';

const PLOT_H = 120;


/** By day's series, in the legend and the hover: the estimate dashed, what was sent solid, the gap between them saved. */
const BY_DAY_LEGEND: LegendItem[] = [
  { label: 'Without WhiteRoom, est.', token: 'chart-neutral', kind: 'dashed' },
  { label: 'With WhiteRoom', token: 'chart-1', kind: 'solid' },
  { label: 'Saved', token: 'chart-1', kind: 'outline' },
];

/** One day of By day, as the chart draws it and its Table view lists it. */
export interface ByDayRow { day: string; without: number; used: number; saved: number; usd: number | null }

/** By day's rows: each day's input with WhiteRoom, the estimate without it, and what it saved (dollars where the day has them). */
export function byDayRows(days: DaySavings[], usdByDay?: Record<string, number> | null): ByDayRow[] {
  return days.map((d) => {
    const usd = usdByDay?.[d.day];
    return { day: d.day, without: d.used + d.saved, used: d.used, saved: d.saved, usd: d.saved > 0 && usd != null && usd > 0 ? usd : null };
  });
}

/**
 * Saved by WhiteRoom and Model routing as one total, with both parts on
 * show. Only where routing has a figure: without one there is nothing to add
 * and the card above already says it all. Routing's part is signed.
 */
export function SavedInTotal({ whiteRoomMicros, partial, route }: { whiteRoomMicros: number; partial: boolean; route: RouteSaved | null }) {
  if (!route) return null;
  const total = whiteRoomMicros + route.micros;
  const bar = whiteRoomMicros > 0 || route.micros > 0;
  return (
    <div className="wr-pcard" style={{ marginBottom: 16, padding: '14px 20px' }}>
      <div className="wr-ctrl__row" style={{ borderBottom: 0, padding: 0 }}>
        <span className="wr-ctrl__name">Saved in total</span>
        <span className="wr-cap">
          <strong className="wr-strong" style={{ color: total > 0 ? 'var(--ok)' : undefined }}>{total < 0 && '−'}{fmtCost(Math.abs(total))}{partialMark(partial || route.partial)}</strong>
          {' '}· {bar && <><MarkKey token="chart-1" kind="block" />{' '}</>}{fmtCost(whiteRoomMicros)} from less input sent and caching
          {' '}· {bar && route.micros > 0 && <><MarkKey token="chart-3" kind="block" />{' '}</>}{fmtCost(Math.abs(route.micros))} {route.micros < 0 ? 'more spent by' : 'from'} Model routing{partialMark(route.partial)}{!route.measured && ' (estimate)'}
        </span>
      </div>
      {/* The same two figures as one bar. Routing that cost more isn't a share of what was saved: it stays in words. */}
      {bar && (
        <div className="wr-saved-split">
          <SplitBar
            label="Saved in total" format={fmtCost} height={10}
            parts={[
              { label: 'Less input sent and caching', value: whiteRoomMicros, token: 'chart-1' },
              ...(route.micros > 0 ? [{ label: 'Model routing', value: route.micros, token: 'chart-3' as const }] : []),
            ]}
          />
        </div>
      )}
      <p className="wr-cap" style={{ margin: '6px 0 0' }}>
        {route.measured
          ? `Model routing is measured against runs left on the model asked for, over whole days, so it can cover a little more than the range shown.${route.partOfFleet ? ' It covers part of your fleet so far: the rest needs more runs.' : ''}`
          : 'Model routing is an estimate until enough runs are measured: the same calls at the two models’ list prices.'}
        {' '}WhiteRoom doesn’t charge for it.
      </p>
    </div>
  );
}

/**
 * Cost › Input sent to your models: the input tokens with WhiteRoom and the
 * estimate without, always on show, for the page's range when `range` is given,
 * else for the 7 days. Under them, folded, the same per day with what each day
 * saved: always the last 7 calendar days, whatever the range, so its label says so.
 * `usdByDay` adds each day's dollars to its label.
 */
export function TokensCompare({ days, usdByDay, range, unavailable = false, defaultOpen = false }: {
  /** Each day's input and saved tokens (the last 7 days); null when input per day is unknown: no By day. */
  days: DaySavings[] | null;
  usdByDay?: Record<string, number> | null;
  /** The page range's totals and its label ("last 24 h"); the bars and words follow it. */
  range?: { used: number; saved: number; label: string } | null;
  /** The range's figures couldn't be read: no bars (never the 7 days' under another range's name). */
  unavailable?: boolean;
  defaultOpen?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const bodyId = useId();
  const dayRows = days ?? [];
  const week = tokenTotals(dayRows);
  const { used, saved } = range ?? week;
  const without = used + saved;
  const label = range?.label ?? 'last 7 days';
  const energy = fmtEnergy(saved);
  const empty = without === 0;
  const max = Math.max(...dayRows.map((d) => d.used + d.saved), 0);
  const fewer = fewerTokens(saved, used);
  const rows = byDayRows(dayRows, usdByDay);

  return (
    <div className="wr-pcard wr-tokens" style={{ marginBottom: 16, overflow: 'hidden' }}>
      <div className="wr-tokens__head">
        <h3 className="wr-pcard__title">Input sent to your models</h3>
        {!unavailable && fewer && <span className="wr-cap wr-tokens__saved">{fewer}</span>}
      </div>
      {unavailable ? (
        <p className="wr-cap" style={{ margin: 0, padding: '0 20px 16px' }}>Couldn’t load, retrying on the next refresh.</p>
      ) : empty ? (
        <p className="wr-cap" style={{ margin: 0, padding: '0 20px 16px' }}>No input reached your models {inRange(label)}.</p>
      ) : (
        <>
          <div className="wr-tokens__totals" role="img" aria-label={`${label.charAt(0).toUpperCase()}${label.slice(1)}: without WhiteRoom about ${fmtTokens(without)} tokens, with WhiteRoom ${fmtTokens(used)} tokens.${fewer ? ` ${fewer}.` : ''}`}>
            <span className="wr-lbl">Without WhiteRoom, est.</span>
            <div className="wr-tokens__track"><div className="wr-tokens__bar wr-tokens__bar--without" style={{ width: 'calc((100% - 72px) * 1)' }} /><strong>{fmtTokens(without)}</strong></div>
            <span className="wr-lbl" style={{ color: 'var(--tx)' }}>With WhiteRoom</span>
            <div className="wr-tokens__track"><div className="wr-tokens__bar wr-tokens__bar--with" style={{ width: `calc((100% - 72px) * ${(used / without).toFixed(3)})` }} /><strong>{fmtTokens(used)}</strong></div>
          </div>
          <p className="wr-cap" style={{ margin: 0, padding: '4px 20px 12px' }}>
            {!fewer && 'Nothing saved in this range. '}The input your agents sent to the models {inRange(label)}, with WhiteRoom and an estimate without it. Includes cached input; output isn’t counted.
            {energy && <> About {energy.replace(/^≈/, '')} less energy, estimated from the tokens saved.</>}
          </p>
        </>
      )}
      {/* By day is the 7 days: it shows whenever they have calls, even when the picked range has none or couldn't be read. */}
      {max > 0 && (
        <Disclosure label="By day · last 7 days" open={open} onToggle={() => setOpen((v) => !v)} controls={bodyId}>
          <div className="wr-tokens__byday">
            <ChartCard<ByDayRow>
              title="Last 7 days" name="Input sent to your models by day, last 7 days" legend={BY_DAY_LEGEND} height={PLOT_H}
              table={{
                rowKey: (r) => r.day,
                rows,
                columns: [
                  { key: 'day', header: 'Day', width: 'minmax(120px,1fr)', render: (r) => dayLabel(r.day) },
                  { key: 'without', header: 'Without WhiteRoom, est.', width: 'minmax(110px,1fr)', numeric: true, render: (r) => fmtTokens(r.without) },
                  { key: 'with', header: 'With WhiteRoom', width: 'minmax(110px,1fr)', numeric: true, render: (r) => fmtTokens(r.used) },
                  { key: 'saved', header: 'Saved', width: 'minmax(90px,1fr)', numeric: true, render: (r) => fmtTokens(r.saved) },
                  { key: 'usd', header: 'Saved, $', width: 'minmax(90px,1fr)', numeric: true, render: (r) => (r.usd != null ? fmtCost(r.usd) : '—') },
                ],
              }}
            >
              <GapArea
                label="Input sent to your models per day, last 7 days" format={fmtTokens} height={PLOT_H}
                days={rows.map((r) => ({ key: r.day, label: dayLabel(r.day), upper: r.without, lower: r.used }))}
              />
              {/* What each day saved, on show under its column (not only in the hover). */}
              <div className="wr-tokens__daynotes">
                {rows.map((r) => (
                  <div key={r.day}>
                    <span className="wr-sr-only">{dayLabel(r.day)}: </span>
                    {r.saved > 0 && <div className="wr-cap wr-tokens__saved">{fmtTokens(r.saved)} saved</div>}
                    {r.usd != null && <div className="wr-cap wr-tokens__usd">{fmtCost(r.usd)}</div>}
                  </div>
                ))}
              </div>
            </ChartCard>
          </div>
        </Disclosure>
      )}
    </div>
  );
}
