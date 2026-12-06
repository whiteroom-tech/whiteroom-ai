'use client';

import { FocusRing, useChartPoints, SrOnly, type TipRow } from './interaction';
import { allZero, clean, colX, linePath, loneIndexes, maxOf, valY, type Maybe } from './scale';
import { chartColor, CHART_GRID } from './tokens';

export type TrendPoint = { key: string; label: string; value: Maybe };

/**
 * A sparkline: one series, an optional dashed prior period and an optional
 * end dot. No axes; the tile's own number stays the main figure, and the
 * values are in the hover. A lone point is a dot, a null is a gap, all zeros
 * is a flat baseline.
 */
export function TrendLine({ points, prior, format, height = 44, label, seriesName = 'This period', priorName = 'Prior period', endDot = true }: {
  points: TrendPoint[];
  /** The same columns one period earlier, drawn dashed in the neutral colour. */
  prior?: Maybe[];
  format: (v: number) => string;
  /** 36 to 50. */
  height?: number;
  /** The chart's accessible name, e.g. "Calls, last 7 days". */
  label: string;
  seriesName?: string;
  priorName?: string;
  endDot?: boolean;
}) {
  const h = Math.max(36, Math.min(50, height));
  const values = points.map((p) => p.value);
  const pri = prior ? points.map((_, i) => prior[i] ?? null) : null;
  const max = maxOf(values, pri ?? []);
  const n = points.length;
  const fmt = (v: Maybe) => { const c = clean(v); return c == null ? 'No data' : format(c); };
  const pts = useChartPoints({
    n,
    tip: (i) => {
      const rows: TipRow[] = [{ name: seriesName, value: fmt(values[i]), token: 'chart-1', kind: 'solid' }];
      if (pri) rows.push({ name: priorName, value: fmt(pri[i]), token: 'chart-neutral', kind: 'dashed' });
      return { label: points[i].label, rows };
    },
  });
  if (n === 0) return null;

  const last = [...values.keys()].reverse().find((i) => clean(values[i]) != null);
  const dots = new Set(loneIndexes(values));
  if (endDot && last != null) dots.add(last);
  const zero = allZero(values, pri ?? []);

  return (
    <div className="wr-chart wr-trend" role="group" aria-label={zero ? `${label}. None in this range` : label} {...pts.frameProps} style={{ height: h }}>
      <svg className="wr-chart__svg" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
        {zero && <line x1="0" x2="100" y1="99" y2="99" stroke={CHART_GRID} strokeWidth="1" vectorEffect="non-scaling-stroke" />}
        {pri && <path d={linePath(pri, max)} fill="none" stroke={chartColor('chart-neutral')} strokeWidth="2" strokeDasharray="4 3" vectorEffect="non-scaling-stroke" strokeLinejoin="round" strokeLinecap="round" />}
        <path d={linePath(values, max)} fill="none" stroke={chartColor('chart-1')} strokeWidth="2" vectorEffect="non-scaling-stroke" strokeLinejoin="round" strokeLinecap="round" />
      </svg>
      {[...dots].map((i) => (
        <span key={i} aria-hidden="true" className="wr-chart__dot" style={{ left: `${colX(i, n)}%`, top: `${valY(clean(values[i])!, max)}%`, background: chartColor('chart-1') }} />
      ))}
      {pts.active >= 0 && <span aria-hidden="true" className="wr-chart__guide" style={{ left: `${colX(pts.active, n)}%` }} />}
      <FocusRing i={pts.focused} n={n} value={pts.focused >= 0 ? clean(values[pts.focused]) : null} max={max} />
      {zero && <p className="wr-chart__zero">None in this range</p>}
      <div className="wr-chart__cols">
        {points.map((p, i) => <span key={p.key} {...pts.pointProps(i)} className="wr-chart__col" />)}
      </div>
      <SrOnly live>{pts.live}</SrOnly>
      {pts.tipNode}
    </div>
  );
}
