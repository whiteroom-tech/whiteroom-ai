// Chart colours, by CSS variable. The --chart-* values are defined per theme
// in the dashboard's app/globals.css (Dashboard UX spec, B2); status colours
// (ok, warn, bad) are the existing tokens.
import { color } from '../theme';

export type ChartToken =
  | 'chart-1' | 'chart-2' | 'chart-3' | 'chart-4' | 'chart-5' | 'chart-neutral' | 'chart-track'
  | 'ok' | 'warn' | 'bad';

/** `chartColor('chart-1')` is `'var(--chart-1)'`, for inline styles and SVG paint. */
export function chartColor(token: ChartToken): string {
  return `var(--${token})`;
}

/** The wash under a line and the "saved" gap. */
export const CHART_FILL = color.chartFill;
/** Gridlines and the baseline. */
export const CHART_GRID = color.chartGrid;
/** The empty part of a bar, strip or ring. */
export const CHART_TRACK = color.chartTrack;

/**
 * How a mark is drawn, so a series never relies on colour alone, and the
 * legend swatch mirrors it: solid line, dashed line (prior period,
 * estimates), block (a bar or filled part), outline (an empty box in the
 * series colour, "saved" or "incomplete"), dot (markers), dashedBlock (a
 * filled box with a dashed edge, a part that is switched off).
 */
export type MarkKind = 'solid' | 'dashed' | 'block' | 'outline' | 'dot' | 'dashedBlock';

/** Fill style for a part of a bar or strip. `dashed`: the fill with a dashed edge, for a part that is switched off. */
export type PartPattern = 'solid' | 'outline' | 'hatch' | 'dashed';

/** Inline paint for a bar part, strip cell or legend swatch with `pattern`. */
export function partPaint(token: ChartToken, pattern: PartPattern = 'solid'): React.CSSProperties {
  const c = chartColor(token);
  if (pattern === 'outline') return { background: 'transparent', boxShadow: `inset 0 0 0 2px ${c}` };
  if (pattern === 'hatch') {
    return {
      background: `repeating-linear-gradient(45deg, ${c} 0 2px, transparent 2px 5px)`,
      boxShadow: `inset 0 0 0 1px ${c}`,
    };
  }
  // A border, not an outline: the focus ring is an outline, and an inline one here would hide it.
  if (pattern === 'dashed') return { background: c, border: `1px dashed ${chartColor('chart-neutral')}`, boxSizing: 'border-box' };
  return { background: c };
}

/** The legend or hover swatch that matches a part drawn with `pattern`. */
export function partMark(pattern: PartPattern = 'solid'): MarkKind {
  return pattern === 'outline' ? 'outline' : pattern === 'dashed' ? 'dashedBlock' : 'block';
}
