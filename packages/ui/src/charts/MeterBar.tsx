'use client';

import { SrOnly, useChartPoints } from './interaction';
import { clean } from './scale';
import { CHART_TRACK, chartColor, type ChartToken } from './tokens';

/**
 * One value against the largest in its list, on a track (a row's share of
 * the biggest row). The figure itself sits beside it as text; the meter adds
 * the shape. `interactive={false}` drops the tab stop and hover in long
 * lists where the row already reads the value out.
 */
export function MeterBar({ value, max, token = 'chart-1', label, format = (v) => v.toLocaleString('en-US'), interactive = true }: {
  value: number | null;
  max: number;
  token?: ChartToken;
  /** What the value is, e.g. "lead-agent, input tokens". */
  label: string;
  format?: (v: number) => string;
  interactive?: boolean;
}) {
  const v = clean(value);
  const m = clean(max) ?? 0;
  const pct = v == null || m <= 0 ? 0 : Math.min(1, v / m) * 100;
  const text = v == null ? 'No data' : format(v);
  const pts = useChartPoints({ n: interactive ? 1 : 0, tip: () => ({ label, rows: [{ name: m > 0 ? `of ${format(m)}` : 'Amount', value: text, token, kind: 'block' }] }) });
  // The reading sits beside the meter, not inside it: a meter's children are presentational.
  return (<>
    <div
      className="wr-chart wr-meter"
      role="meter"
      aria-label={label}
      aria-valuemin={0}
      // A meter needs max above min, and no number at all when there is no data.
      aria-valuemax={Math.max(m, 1)}
      aria-valuenow={v == null ? undefined : Math.min(Math.max(v, 0), Math.max(m, 1))}
      aria-valuetext={text}
      {...(interactive ? pts.frameProps : {})}
    >
      <span {...(interactive ? pts.pointProps(0) : {})} className="wr-meter__track" style={{ background: CHART_TRACK }}>
        {pct > 0 && <span className="wr-meter__fill" style={{ width: `${pct}%`, background: chartColor(token) }} />}
      </span>
      {interactive && pts.tipNode}
    </div>
    {interactive && <SrOnly live>{pts.live}</SrOnly>}
  </>);
}
