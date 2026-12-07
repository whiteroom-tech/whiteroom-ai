'use client';

import { XLabels, YMax } from './axes';
import { SrOnly, useChartPoints, type TipPlacement, type TipRow } from './interaction';
import { allZero, clean, maxOf, type Maybe } from './scale';
import { chartColor, type ChartToken } from './tokens';

export type BarPoint = {
  key: string;
  label: string;
  /** A shorter label under the bar ("Sun"), where `label` ("Sun, Dec 6") is too long for a column; hover and screen readers keep `label`. */
  tick?: string;
  /** The bar's whole height; null is a missing day, drawn as a gap. */
  value: Maybe;
  /** The part of `value` drawn at the bar's foot in the second colour. */
  foot?: Maybe;
  /** Dots above the bar, one per token (e.g. a flagged call). */
  marks?: ChartToken[];
  /** This bar's colour, in place of the chart's `token` (e.g. days outside the picked range). */
  token?: ChartToken;
};

/**
 * The foot a bar draws: at most its value, 0 when it has none, null on a
 * missing day. Use it in the bar's Table view so the table shows what the
 * chart draws and its hover reads.
 */
export function barFoot(b: Pick<BarPoint, 'value' | 'foot'>): number | null {
  const v = clean(b.value);
  return v == null ? null : Math.min(v, clean(b.foot) ?? 0);
}

// A value above its bar (`showValues`): small text in the caption colour, and the room the plot keeps for it
// (one line of it, plus a marker dot).
const VALUE_STYLE: React.CSSProperties = {
  position: 'absolute', left: '50%', transform: 'translateX(-50%)', fontSize: 'var(--fs-sm)', lineHeight: 1.3,
  color: 'var(--tx2)', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap', pointerEvents: 'none',
};
const VALUE_ROOM = 'calc(var(--fs-sm) * 1.3 + 18px)';

// A bar with any value stays visible next to a far busier one, and so does its foot: the foot keeps 2px of
// its own colour under its 2px separator, and drops the separator when it is the whole bar. This 3px floor
// and `minBarPct` (a floor in percent of the plot) compose: the bar draws at whichever is taller.
const MIN_BAR = 3;
/** Where a drawn bar's top sits above the baseline: its share of the plot, or the 3px floor when that is taller. */
const barTop = (pct: number) => (pct > 0 ? `max(${pct}%, ${MIN_BAR}px)` : '0%');
const PART_FOOT: React.CSSProperties = { minHeight: 4, flex: 'none' };
const WHOLE_FOOT: React.CSSProperties = { minHeight: 2, flex: 'none', borderTop: 0 };

/**
 * Vertical bars by day or hour: bars at most 24px wide with a 4px rounded top
 * and a square foot, an optional stacked foot segment, optional marker dots
 * above a bar, a highlighted range (`highlight`) and a selected bar
 * (`selectedKey`, `onSelect`). `showValues` writes each bar's value above it
 * (zero and missing bars get none); `ticks` picks which bars are labelled. On a phone a long series scrolls sideways
 * inside its card, each bar keeping a 44px tap target.
 */
export function BarSeries({ bars, format, highlight, selectedKey, onSelect, label, height = 160, token = 'chart-1', footToken = 'chart-2', valueName = 'Total', footName = 'Part', markNames = {}, max: sharedMax, minBarPct = 0, zeroTicks = false, onActive, showValues = false, ticks, tipPlacement }: {
  bars: BarPoint[];
  format: (v: number) => string;
  highlight?: Set<string>;
  selectedKey?: string;
  onSelect?: (key: string) => void;
  /** The chart's accessible name. */
  label: string;
  height?: number;
  token?: ChartToken;
  footToken?: ChartToken;
  /** How the hover names the bar's value and its foot. */
  valueName?: string;
  footName?: string;
  /** How the hover names each marker, by token ("Flagged"). */
  markNames?: Partial<Record<ChartToken, string>>;
  /** The top of the scale when several charts share one (a row per agent); never below this chart's own largest value. */
  max?: number;
  /** The least height a bar above zero draws at, in percent of the plot, so a small count on a shared scale still shows. */
  minBarPct?: number;
  /** Draws a short tick on the baseline for a day at zero, so every column can be told apart. */
  zeroTicks?: boolean;
  /** The bar under the pointer or the arrow keys, by key, as it changes; null when the bubble closes (leave, blur, Esc). */
  onActive?: (key: string | null) => void;
  /** Writes each bar's value above it, with room kept at the top of the plot. */
  showValues?: boolean;
  /**
   * Which bars get a label under them, by index (e.g. every 7th day), each under its own bar. Without it a
   * long series labels only its first, middle and last bar, which a sideways-scrolling chart can scroll out of view.
   */
  ticks?: number[];
  /** Where the hover bubble prefers to sit; default above the bar. */
  tipPlacement?: TipPlacement;
}) {
  const n = bars.length;
  const values = bars.map((b) => b.value);
  const max = Math.max(maxOf(values), clean(sharedMax) ?? 0);
  const fmt = (v: Maybe) => { const c = clean(v); return c == null ? 'No data' : format(c); };
  const hasFoot = bars.some((b) => b.foot != null);
  const pts = useChartPoints({
    n,
    tip: (i) => {
      const b = bars[i];
      const rows: TipRow[] = [{ name: valueName, value: fmt(b.value), token: b.token ?? token, kind: 'block' }];
      if (hasFoot) rows.push({ name: footName, value: fmt(barFoot(b)), token: footToken, kind: 'block' });
      for (const m of b.marks ?? []) rows.push({ name: markNames[m] ?? 'Marker', value: '', token: m, kind: 'dot' });
      return { label: b.label, rows, note: b.key === selectedKey ? 'Selected' : undefined };
    },
    onSelect: onSelect ? (i) => onSelect(bars[i].key) : undefined,
    onActive: onActive ? (i) => onActive(bars[i]?.key ?? null) : undefined,
    tipPlacement,
  });
  if (n === 0) return null;
  const zero = allZero(values);

  return (
    <div className="wr-chart wr-bars" role="group" aria-label={zero ? `${label}. None in this range` : label} {...pts.frameProps}>
      <YMax text={format(max)} />
      <div className="wr-bars__scroll">
        <div className="wr-bars__inner" style={{ ['--n' as string]: n }}>
          <div className="wr-chart__plot wr-bars__plot" style={{ height, paddingTop: showValues ? VALUE_ROOM : undefined }}>
            {bars.map((b, i) => {
              const v = clean(b.value);
              const foot = barFoot(b);
              const pct = v == null || max <= 0 || v <= 0 ? 0 : Math.max((v / max) * 100, minBarPct);
              const cls = ['wr-bars__col', highlight?.has(b.key) && 'is-hl', b.key === selectedKey && 'is-selected', pts.focused === i && 'is-focus', pts.active === i && 'is-active', onSelect && 'is-link'].filter(Boolean).join(' ');
              return (
                <div key={b.key} {...pts.pointProps(i)} className={cls}>
                  {!!b.marks?.length && (
                    <span className="wr-bars__marks" aria-hidden="true" style={{ bottom: `calc(${barTop(pct)} + 4px)` }}>
                      {b.marks.map((m, k) => <span key={k} className="wr-bars__mark" style={{ background: chartColor(m) }} />)}
                    </span>
                  )}
                  {zeroTicks && v === 0 && <span className="wr-bars__tick" aria-hidden="true" />}
                  {showValues && pct > 0 && (
                    <span className="wr-bars__val" aria-hidden="true" style={{ ...VALUE_STYLE, bottom: `calc(${barTop(pct)} + ${b.marks?.length ? b.marks.length * 10 + 6 : 2}px)` }}>{format(v!)}</span>
                  )}
                  {pct > 0 && (
                    <span className="wr-bars__bar" aria-hidden="true" style={{ height: `${pct}%`, minHeight: MIN_BAR, background: chartColor(b.token ?? token) }}>
                      {foot != null && foot > 0 && v! > 0 && (
                        <span className="wr-bars__foot" style={{ height: `${(foot / v!) * 100}%`, background: chartColor(footToken), ...(foot >= v! ? WHOLE_FOOT : PART_FOOT) }} />
                      )}
                    </span>
                  )}
                </div>
              );
            })}
            {zero && <p className="wr-chart__zero">None in this range</p>}
          </div>
          <XLabels labels={bars.map((b) => b.tick ?? b.label)} every={12} ticks={ticks} />
        </div>
      </div>
      <SrOnly live>{pts.live}</SrOnly>
      {pts.tipNode}
    </div>
  );
}
