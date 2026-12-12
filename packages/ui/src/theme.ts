// Shared typography tokens. The families load through next/font in the
// dashboard's app/layout.tsx; globals.css maps them to --font-sans/-mono.
/** Headings and figures. Same family as body text (Jost) since B1; kept as its own name so headings can change in one place. */
export const FONT_DISPLAY = 'var(--font-sans)';
export const FONT_MONO = 'var(--font-mono)';
/** The "WhiteRoom" wordmark only (Chakra Petch 700). A brand asset: never use it for other text. */
export const FONT_WORDMARK = 'var(--font-wordmark), sans-serif';
/** BrandLink's wordmark only (Inter 900). A brand asset: never use it for other text. */
export const FONT_WORDMARK_BRAND = 'var(--font-wordmark-brand), sans-serif';

// Color tokens from the redesign handoff (README › Design tokens). Values live
// in the dashboard's app/globals.css under .wr-shell, per theme; components
// reference them through these names instead of writing var() strings or raw
// colors by hand.
export const COLOR_TOKENS = [
  'bg', 'card', 'sunk', 'raised', 'line', 'line2', 'track',
  'tx', 'tx2', 'tx3', 'brand', 'brand-dim', 'on-brand',
  'ok', 'warn', 'warn-bg', 'warn-line', 'bad', 'bad-dim', 'ho', 'overlay',
  // Chart marks only (lines, bars, dots, fills), never text: labels use tx, tx2 or tx3.
  'chart-1', 'chart-2', 'chart-3', 'chart-4', 'chart-5', 'chart-neutral', 'chart-fill', 'chart-grid', 'chart-track',
] as const;

export type ColorToken = (typeof COLOR_TOKENS)[number];

/** `color.brand` is `'var(--brand)'`, for inline styles. */
export const color = {
  bg: 'var(--bg)',
  card: 'var(--card)',
  sunk: 'var(--sunk)',
  raised: 'var(--raised)',
  line: 'var(--line)',
  line2: 'var(--line2)',
  track: 'var(--track)',
  tx: 'var(--tx)',
  tx2: 'var(--tx2)',
  tx3: 'var(--tx3)',
  brand: 'var(--brand)',
  brandDim: 'var(--brand-dim)',
  onBrand: 'var(--on-brand)',
  ok: 'var(--ok)',
  warn: 'var(--warn)',
  warnBg: 'var(--warn-bg)',
  warnLine: 'var(--warn-line)',
  bad: 'var(--bad)',
  badDim: 'var(--bad-dim)',
  ho: 'var(--ho)',
  overlay: 'var(--overlay)',
  chart1: 'var(--chart-1)',
  chart2: 'var(--chart-2)',
  chart3: 'var(--chart-3)',
  chart4: 'var(--chart-4)',
  chart5: 'var(--chart-5)',
  chartNeutral: 'var(--chart-neutral)',
  chartFill: 'var(--chart-fill)',
  chartGrid: 'var(--chart-grid)',
  chartTrack: 'var(--chart-track)',
} as const;
