// Display for the planner: exact strings from the calculation's bigints, en-US, with a true
// minus sign. Mirrors the calculator page's formatting so the same plan reads the same.

const group = (s: string) => s.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
const sign = (v: bigint, plus: boolean) => (v < BigInt(0) ? '−' : plus && v > BigInt(0) ? '+' : '');
const abs = (v: bigint) => (v < BigInt(0) ? -v : v);

/** Cents as dollars: $1,234 or $1,234.50; `plus` marks gains with "+". */
export function money(cents: bigint, plus = false): string {
  const a = abs(cents), c = a % BigInt(100);
  return `${sign(cents, plus)}$${group(String(a / BigInt(100)))}${c ? '.' + String(c).padStart(2, '0') : ''}`;
}

/** Cents as dollars, always with cents ($7.45). */
export function moneyCents(cents: bigint): string {
  const a = abs(cents);
  return `${sign(cents, false)}$${group(String(a / BigInt(100)))}.${String(a % BigInt(100)).padStart(2, '0')}`;
}

/** Tenths as one decimal: 150.0. */
export function tenths(v: bigint, plus = false): string {
  const a = abs(v);
  return `${sign(v, plus)}${group(String(a / BigInt(10)))}.${String(a % BigInt(10))}`;
}

/** Tenths of an hour as whole hours, rounded, no unit: 3004 -> "300". */
export function wholeHours(tenthsOfHour: bigint): string {
  return group(String((abs(tenthsOfHour) + BigInt(5)) / BigInt(10)));
}

/** Tenths of an hour, rounded to whole hours for a tile: 300 h. */
export function hours(tenthsOfHour: bigint): string {
  return `${wholeHours(tenthsOfHour)} h`;
}

/** Basis points as a percent with one decimal: 9500 -> 95.0%. */
export function bpsPct(bps: number): string {
  return `${(bps / 100).toFixed(1)}%`;
}

/** Wire integers back to the text a person typed: 450000 cents -> "4,500", 1250 min100 -> "12.5", 450010 cents -> "4,500.10". */
export function wireText(value: number, decimals: 0 | 2, isMoney = false): string {
  if (decimals === 0) return group(String(value));
  const neg = value < 0, a = Math.abs(value);
  const whole = group(String(Math.floor(a / 100)));
  const frac = String(a % 100).padStart(2, '0');
  return `${neg ? '-' : ''}${frac === '00' ? whole : `${whole}.${isMoney ? frac : frac.replace(/0$/, '')}`}`;
}
