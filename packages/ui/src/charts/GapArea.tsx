'use client';

import { XLabels, YMax } from './axes';
import { FocusRing, SrOnly, useChartPoints } from './interaction';
import { allZero, bandPath, clean, colX, linePath, loneIndexes, maxOf, valY, type Maybe } from './scale';
import { chartColor, CHART_FILL, CHART_GRID } from './tokens';

export type GapDay = { key: string; label: string; upper: Maybe; lower: Maybe };

/**
 * Two lines with the space between them filled: "without" (upper, neutral,
 * dashed) against "with" (lower, series 1, solid). The filled gap is what
 * was saved. Hover snaps to the nearest day column and lists both values and
 * the gap. `selectedKey` marks the picked day with the guide line.
 */
export function GapArea({ days, format, selectedKey, onSelect, label, height = 160, upperName = 'Without WhiteRoom, est.', lowerName = 'With WhiteRoom', gapName = 'Saved' }: {
  days: GapDay[];
  format: (v: number) => string;
  selectedKey?: string;
  onSelect?: (key: string) => void;
  /** The chart's accessible name. */
  label: string;
  height?: number;
  upperName?: string;
  lowerName?: string;
  gapName?: string;
}) {
  const n = days.length;
  const upper = days.map((d) => d.upper);
  const lower = days.map((d) => d.lower);
  const max = maxOf(upper, lower);
  const fmt = (v: Maybe) => { const c = clean(v); return c == null ? 'No data' : format(c); };
  const gap = (i: number) => { const u = clean(upper[i]); const l = clean(lower[i]); return u == null || l == null ? null : Math.max(0, u - l); };
  const pts = useChartPoints({
    n,
    tip: (i) => ({
      label: days[i].label,
      rows: [
        { name: upperName, value: fmt(upper[i]), token: 'chart-neutral', kind: 'dashed' },
        { name: lowerName, value: fmt(lower[i]), token: 'chart-1', kind: 'solid' },
        { name: gapName, value: fmt(gap(i)), token: 'chart-1', kind: 'outline' },
      ],
      note: days[i].key === selectedKey ? 'Selected' : undefined,
    }),
    onSelect: onSelect ? (i) => onSelect(days[i].key) : undefined,
  });
  if (n === 0) return null;

  const zero = allZero(upper, lower);
  const sel = selectedKey == null ? -1 : days.findIndex((d) => d.key === selectedKey);
  const guide = pts.active >= 0 ? pts.active : sel;
  const dot = (vals: Maybe[], token: 'chart-1' | 'chart-neutral') => loneIndexes(vals).map((i) => (
    <span key={`${token}-${i}`} aria-hidden="true" className="wr-chart__dot" style={{ left: `${colX(i, n)}%`, top: `${valY(clean(vals[i])!, max)}%`, background: chartColor(token) }} />
  ));
  const focusVal = pts.focused >= 0 ? clean(lower[pts.focused]) ?? clean(upper[pts.focused]) : null;

  return (
    <div className="wr-chart wr-gap" role="group" aria-label={zero ? `${label}. None in this range` : label} {...pts.frameProps}>
      <YMax text={format(max)} />
      <div className="wr-chart__plot" style={{ height }}>
        <svg className="wr-chart__svg" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          <line x1="0" x2="100" y1="0" y2="0" stroke={CHART_GRID} strokeWidth="1" vectorEffect="non-scaling-stroke" />
          <line x1="0" x2="100" y1="100" y2="100" stroke={CHART_GRID} strokeWidth="1" vectorEffect="non-scaling-stroke" />
          <path d={bandPath(upper, lower, max)} fill={CHART_FILL} stroke="none" />
          <path d={linePath(upper, max)} fill="none" stroke={chartColor('chart-neutral')} strokeWidth="2" strokeDasharray="5 4" vectorEffect="non-scaling-stroke" strokeLinejoin="round" strokeLinecap="round" />
          <path d={linePath(lower, max)} fill="none" stroke={chartColor('chart-1')} strokeWidth="2" vectorEffect="non-scaling-stroke" strokeLinejoin="round" strokeLinecap="round" />
        </svg>
        {dot(upper, 'chart-neutral')}
        {dot(lower, 'chart-1')}
        {guide >= 0 && <span aria-hidden="true" className={`wr-chart__guide${guide === sel ? ' is-selected' : ''}`} style={{ left: `${colX(guide, n)}%` }} />}
        <FocusRing i={pts.focused} n={n} value={focusVal} max={max} />
        {zero && <p className="wr-chart__zero">None in this range</p>}
        <div className="wr-chart__cols">
          {days.map((d, i) => <span key={d.key} {...pts.pointProps(i)} className={`wr-chart__col${onSelect ? ' is-link' : ''}`} />)}
        </div>
      </div>
      <XLabels labels={days.map((d) => d.label)} />
      <SrOnly live>{pts.live}</SrOnly>
      {pts.tipNode}
    </div>
  );
}
