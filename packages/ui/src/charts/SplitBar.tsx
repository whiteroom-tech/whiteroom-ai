'use client';

import { SrOnly, useChartPoints } from './interaction';
import { clean, shares } from './scale';
import { CHART_TRACK, partMark, partPaint, type ChartToken, type PartPattern } from './tokens';

export type SplitPart = {
  label: string; value: number | null; token: ChartToken; pattern?: PartPattern;
  /** The share as the page prints it elsewhere ("3%"), so the hover and the reading say the same; default: worked out here, rounded. */
  shareText?: string;
};

// A share just short of whole never reads as 100%, and a sliver never as 0%.
const pctText = (f: number) => (f > 0 && f < 0.01 ? '<1%' : f >= 0.995 && f < 1 ? '>99%' : `${Math.round(f * 100)}%`);

/**
 * One horizontal bar split into parts in proportion, a 2px gap between them.
 * With `total` above the parts' sum, the rest shows as track. A part at zero
 * draws nothing. Hover or arrow keys give each part's name, amount and share.
 */
export function SplitBar({ parts, total, height = 12, label, format = (v) => v.toLocaleString('en-US'), tabStop = true }: {
  parts: SplitPart[];
  total?: number;
  /** 6 to 16: 10 and up on its own, 6 for a thin bar over a row's own figure. */
  height?: number;
  /** The bar's accessible name, e.g. "Agents by status". */
  label: string;
  format?: (v: number) => string;
  /** False in long lists where the row's own text gives the counts: no tab stop, hover stays. */
  tabStop?: boolean;
}) {
  const h = Math.max(6, Math.min(16, height));
  const f = shares(parts.map((p) => p.value), total);
  const shown = parts.map((p, i) => ({ p, i, f: f[i] })).filter((x) => x.f > 0);
  const rest = 1 - f.reduce((a, b) => a + b, 0);
  const pts = useChartPoints({
    n: shown.length,
    tip: (k) => {
      const { p, f: share } = shown[k];
      return { label: p.label, rows: [{ name: p.shareText ?? pctText(share), value: format(clean(p.value) ?? 0), token: p.token, kind: partMark(p.pattern) }] };
    },
  });
  // The end parts take the bar's rounded ends themselves, so an edged part (outline, dashed) closes cleanly instead of being cut off.
  const END = 99;
  const ends = (k: number): React.CSSProperties => {
    const left = k === 0 ? END : 0, right = k === shown.length - 1 && rest <= 0.0005 ? END : 0;
    return left || right ? { borderRadius: `${left}px ${right}px ${right}px ${left}px` } : {};
  };
  const reading = parts.map((p, i) => `${p.label} ${format(clean(p.value) ?? 0)} (${p.shareText ?? pctText(f[i])})`).join(', ');

  return (
    <div className="wr-chart wr-split" role="group" aria-label={`${label}: ${shown.length ? reading : 'none'}`} {...pts.frameProps} tabIndex={tabStop ? pts.frameProps.tabIndex : undefined}>
      <div className="wr-split__bar" style={{ height: h, background: shown.length ? undefined : CHART_TRACK }}>
        {shown.map(({ p, f: share }, k) => (
          <span
            key={`${p.label}-${k}`}
            {...pts.pointProps(k)}
            className={`wr-split__part${pts.focused === k ? ' is-focus' : ''}`}
            // The bar clips what's outside it, so the focused part's ring is drawn just inside its own edge.
            style={{ flexGrow: share, ...ends(k), ...partPaint(p.token, p.pattern), ...(pts.focused === k ? { outlineOffset: -2 } : {}) }}
          />
        ))}
        {shown.length > 0 && rest > 0.0005 && <span className="wr-split__part wr-split__rest" style={{ flexGrow: rest, background: CHART_TRACK }} />}
      </div>
      <SrOnly live>{pts.live}</SrOnly>
      {pts.tipNode}
    </div>
  );
}
