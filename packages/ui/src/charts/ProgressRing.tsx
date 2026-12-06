'use client';

import { SrOnly, useChartPoints } from './interaction';
import { clean } from './scale';
import { CHART_TRACK, chartColor, type ChartToken } from './tokens';

/**
 * n of t as a ring, the number in the middle (in HTML, so it scales with
 * Text size). A null value draws an empty ring with `nullText` under it.
 */
export function ProgressRing({ value, total, label, nullText = 'Not checked yet', token = 'chart-1', size = 64 }: {
  value: number | null;
  total: number;
  /** What is counted, e.g. "Agents that passed". */
  label: string;
  nullText?: string;
  token?: ChartToken;
  size?: number;
}) {
  const t = Math.round(clean(total) ?? 0);
  // A value that isn't a finite number is missing, as in the other charts.
  const shown = clean(value);
  const v = shown == null ? null : Math.min(t, Math.round(shown));
  const frac = v == null || t <= 0 ? 0 : v / t;
  const reading = v == null ? nullText : `${v} of ${t}`;
  const pts = useChartPoints({ n: 1, tip: () => ({ label, rows: [v == null ? { name: nullText, value: '' } : { name: `of ${t}`, value: String(v), token, kind: 'block' }] }) });
  const r = 42;
  const c = 2 * Math.PI * r;
  // The reading sits beside the ring, not inside it: an image's children are presentational.
  return (<>
    <div className="wr-chart wr-ring" role="img" aria-label={`${label}: ${reading}`} {...pts.frameProps}>
      <span {...pts.pointProps(0)} className={`wr-ring__box${pts.focused === 0 ? ' is-focus' : ''}`} style={{ width: size, height: size }}>
        <svg viewBox="0 0 100 100" width={size} height={size} aria-hidden="true">
          <circle cx="50" cy="50" r={r} fill="none" stroke={CHART_TRACK} strokeWidth="10" />
          {frac > 0 && (
            <circle cx="50" cy="50" r={r} fill="none" stroke={chartColor(token)} strokeWidth="10" strokeLinecap={frac < 1 ? 'round' : 'butt'}
              strokeDasharray={`${(frac * c).toFixed(1)} ${c.toFixed(1)}`} transform="rotate(-90 50 50)" />
          )}
        </svg>
        <span className="wr-ring__num" aria-hidden="true">{v == null ? '–' : v}</span>
      </span>
      {v == null && <span className="wr-ring__null">{nullText}</span>}
      {pts.tipNode}
    </div>
    <SrOnly live>{pts.live}</SrOnly>
  </>);
}
