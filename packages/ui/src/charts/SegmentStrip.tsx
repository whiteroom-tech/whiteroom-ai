'use client';

import { SrOnly, useChartPoints } from './interaction';
import { clean } from './scale';
import { partPaint, type ChartToken, type PartPattern } from './tokens';

export type StripSegment = { count: number; token: ChartToken; label: string; pattern?: PartPattern };

/** Past this many cells the strip draws one block per segment instead of single cells. */
export const MAX_CELLS = 40;

/**
 * Equal cells, n of t (a settings check's "6 of 8"): each segment is a run
 * of cells in its colour and pattern. Hover or arrow keys give each
 * segment's name and count; the accessible name reads them all.
 */
export function SegmentStrip({ segments, label }: {
  segments: StripSegment[];
  /** What is counted, e.g. "Settings". */
  label: string;
}) {
  const segs = segments.map((s) => ({ ...s, count: Math.round(clean(s.count) ?? 0) })).filter((s) => s.count > 0);
  const total = segs.reduce((a, s) => a + s.count, 0);
  const cells = total <= MAX_CELLS;
  const pts = useChartPoints({
    n: segs.length,
    tip: (i) => ({ label: segs[i].label, rows: [{ name: `of ${total}`, value: String(segs[i].count), token: segs[i].token, kind: segs[i].pattern === 'outline' ? 'outline' : 'block' }] }),
  });
  const reading = total ? segs.map((s) => `${s.count} ${s.label}`).join(', ') + ` (of ${total})` : 'none';
  return (
    <div className="wr-chart wr-strip" role="group" aria-label={`${label}: ${reading}`} {...pts.frameProps}>
      {segs.map((s, i) => (
        <span key={`${s.label}-${i}`} {...pts.pointProps(i)} className={`wr-strip__seg${pts.focused === i ? ' is-focus' : ''}`} style={{ flexGrow: s.count }}>
          {cells
            ? Array.from({ length: s.count }, (_, k) => <span key={k} className="wr-strip__cell" style={partPaint(s.token, s.pattern)} />)
            : <span className="wr-strip__cell" style={partPaint(s.token, s.pattern)} />}
        </span>
      ))}
      {total === 0 && <span className="wr-strip__seg wr-strip__empty" />}
      <SrOnly live>{pts.live}</SrOnly>
      {pts.tipNode}
    </div>
  );
}
