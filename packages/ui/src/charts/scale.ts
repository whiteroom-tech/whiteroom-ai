// Pure geometry and data-edge helpers shared by the charts. No React.

/** A value a chart can draw: a number, or null for a missing day (drawn as a gap, never 0). */
export type Maybe = number | null | undefined;

/** A finite, non-negative number, or null. NaN, Infinity and negatives count as missing / zero. */
export function clean(v: Maybe): number | null {
  if (v == null || !Number.isFinite(v)) return null;
  return v < 0 ? 0 : v;
}

/** The largest finite value, 0 when there is none. The scale caps here (no headroom, no rounding up). */
export function maxOf(...lists: Maybe[][]): number {
  let m = 0;
  for (const list of lists) for (const v of list) { const c = clean(v); if (c != null && c > m) m = c; }
  return m;
}

/** True when there's at least one value and every present value is 0. */
export function allZero(...lists: Maybe[][]): boolean {
  let seen = false;
  for (const list of lists) for (const v of list) {
    const c = clean(v);
    if (c == null) continue;
    if (c !== 0) return false;
    seen = true;
  }
  return seen;
}

/** X of column `i` of `n`, in 0–100: the column's centre, so lines and bars line up. */
export function colX(i: number, n: number): number {
  return n <= 0 ? 50 : ((i + 0.5) / n) * 100;
}

/** Y of `v` on a 0–100 box drawn top-down; 100 is the baseline. A zero max puts everything on the baseline. */
export function valY(v: number, max: number): number {
  if (!(max > 0)) return 100;
  return 100 - Math.min(1, v / max) * 100;
}

/** Runs of consecutive non-null indexes: a null breaks the line. */
export function runs(values: Maybe[]): number[][] {
  const out: number[][] = [];
  let cur: number[] = [];
  values.forEach((v, i) => {
    if (clean(v) == null) { if (cur.length) out.push(cur); cur = []; }
    else cur.push(i);
  });
  if (cur.length) out.push(cur);
  return out;
}

const f = (n: number) => Number(n.toFixed(2));

/** An SVG path for `values` in a 100×100 box, one subpath per run of two or more points. */
export function linePath(values: Maybe[], max: number): string {
  const n = values.length;
  return runs(values)
    .filter((r) => r.length > 1)
    .map((r) => r.map((i, k) => `${k ? 'L' : 'M'}${f(colX(i, n))} ${f(valY(clean(values[i])!, max))}`).join(''))
    .join('');
}

/** Indexes that stand alone between gaps (or a one-point series): drawn as a dot, since there's no line. */
export function loneIndexes(values: Maybe[]): number[] {
  return runs(values).filter((r) => r.length === 1).map((r) => r[0]);
}

/**
 * The filled band between `upper` and `lower`, one closed subpath per run
 * where both are present. A lone column draws nothing (it has no width).
 */
export function bandPath(upper: Maybe[], lower: Maybe[], max: number): string {
  const n = Math.max(upper.length, lower.length);
  const both = Array.from({ length: n }, (_, i) => (clean(upper[i]) != null && clean(lower[i]) != null ? 1 : null));
  return runs(both)
    .filter((r) => r.length > 1)
    .map((r) => {
      const top = r.map((i, k) => `${k ? 'L' : 'M'}${f(colX(i, n))} ${f(valY(clean(upper[i])!, max))}`).join('');
      const bottom = [...r].reverse().map((i) => `L${f(colX(i, n))} ${f(valY(clean(lower[i])!, max))}`).join('');
      return `${top}${bottom}Z`;
    })
    .join('');
}

/** Where a keyboard key moves the active index; null when the key isn't a chart key. */
export function stepIndex(key: string, i: number, n: number): number | null {
  if (n <= 0) return null;
  const at = i < 0 ? -1 : i;
  switch (key) {
    case 'ArrowRight': case 'ArrowDown': return at < 0 ? 0 : Math.min(n - 1, at + 1);
    case 'ArrowLeft': case 'ArrowUp': return at < 0 ? n - 1 : Math.max(0, at - 1);
    case 'Home': return 0;
    case 'End': return n - 1;
    default: return null;
  }
}

/** Each part's share of `total` (or of the sum), as fractions 0–1 that never add past 1. */
export function shares(values: Maybe[], total?: number): number[] {
  const vals = values.map((v) => clean(v) ?? 0);
  const sum = vals.reduce((a, b) => a + b, 0);
  const whole = total != null && Number.isFinite(total) && total > sum ? total : sum;
  return whole > 0 ? vals.map((v) => v / whole) : vals.map(() => 0);
}
