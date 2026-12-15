// Agent ROI calculation, contract roi-v1 (Agent ROI MVP spec Rev 2.0 §5; Rev 1.1 §3.2, §5.3, §5.4).
//
// A port of the website's roi-calc.js (whiteroom.tech /ai-agent-roi-calculator): the same
// maths, field limits and parsing, so a plan saved here shows the numbers the calculator
// showed. On top of it, the planner-only outputs: cash with a blank (unknown) or entered
// spending reduction, cash ROI, the monthly cumulative balance, payback and cost per
// accepted case. Pure: no DOM, no I/O. The browser and the server's recompute run this file.
//
// Inputs are integers in wire units (cents, hundredths of a minute, basis points). All maths
// is exact BigInt; only final values are rounded, half away from zero. Results are bigint, or
// null when not defined. tsconfig targets ES2017, so bigint constants are built with BigInt().

const n = (v: number | bigint) => BigInt(v);
const ZERO = n(0);
const TEN = n(10);
const TWELVE = n(12);

export const PRESETS = ['claims', 'client_service', 'support', 'custom'] as const;
export type Preset = (typeof PRESETS)[number];

/** The six numeric fields: [wire key, min, max] in wire units. */
export const FIELDS = [
  ['monthlyCases', 1, 10_000_000],
  ['beforeMin100', 0, 144_000],
  ['afterMin100', 0, 144_000],
  ['rateCents', 0, 1_000_000],
  ['monthlyCents', 0, 10_000_000_000],
  ['setupCents', 0, 100_000_000_000],
] as const;
export type NumericKey = (typeof FIELDS)[number][0];

export const KEYS = ['version', 'preset', ...FIELDS.map((f) => f[0])] as const;

/** The closed eight-key estimate: the calculator's download and the `#e=` transfer. */
export interface Estimate {
  version: 1;
  preset: Preset;
  monthlyCases: number;
  beforeMin100: number;
  afterMin100: number;
  rateCents: number;
  monthlyCents: number;
  setupCents: number;
}

const SENSITIVITY = [0, 25, 50, 75, 100].map(n);

/** num/den rounded half away from zero; den > 0. */
export function div(num: bigint, den: bigint): bigint {
  const neg = num < ZERO;
  const a = neg ? -num : num;
  const q = (n(2) * a + den) / (n(2) * den);
  return neg ? -q : q;
}

/**
 * Display text -> integer in wire units, or null. Plain en-US numerals with optional thousands
 * grouping (no leading zero in a grouped number); money may start with "$". No signs, exponents
 * or extra decimals.
 */
export function parseNumber(text: string, decimals: number, money = false): number | null {
  let s = String(text).trim();
  if (money && s[0] === '$') s = s.slice(1);
  const re = decimals ? /^([1-9]\d{0,2}(?:,\d{3})+|\d+)(?:\.(\d+))?$/ : /^([1-9]\d{0,2}(?:,\d{3})+|\d+)$/;
  const m = re.exec(s);
  if (!m) return null;
  const frac = m[2] || '';
  if (frac.length > decimals) return null;
  const v = Number(m[1].replace(/,/g, '') + frac.padEnd(decimals, '0'));
  return Number.isSafeInteger(v) ? v : null;
}

/** parseNumber for an amount that may be negative: a leading "-" or "−" before the "$". */
export function parseSignedMoney(text: string): number | null {
  const s = String(text).trim();
  const neg = s[0] === '-' || s[0] === '−';
  const v = parseNumber(neg ? s.slice(1) : s, 2, true);
  if (v === null) return null;
  return neg && v !== 0 ? -v : v;
}

/** The closed eight-key object. Returns the failing field (or a reason) or null. */
export function checkEstimate(o: unknown): string | null {
  if (!o || typeof o !== 'object' || Array.isArray(o)) return 'not an object';
  const rec = o as Record<string, unknown>;
  const keys = Object.keys(rec);
  if (keys.length !== KEYS.length || !KEYS.every((k) => Object.prototype.hasOwnProperty.call(rec, k))) return 'wrong fields';
  if (rec.version !== 1) return 'version';
  if (!PRESETS.includes(rec.preset as Preset)) return 'preset';
  for (const [k, min, max] of FIELDS) {
    const v = rec[k];
    if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < min || v > max) return k;
  }
  return null;
}

export interface SensitivityRow { pct: number; netCents: bigint; roiTenths: bigint }

export interface EstimateResult {
  releasedHoursTenths: bigint;
  monthlyLaborValueCents: bigint;
  annualLaborValueCents: bigint;
  investmentCents: bigint;
  netCapacityCents: bigint;
  capacityRoiTenths: bigint | null;
  monthlyCashNeededCents: bigint;
  laborConversionTenths: bigint | null;
  sensitivity: SensitivityRow[] | null;
}

/** The public calculator's result: identical to roi-calc.js calculate(). Throws on an invalid estimate. */
export function calculate(o: Estimate): EstimateResult {
  const err = checkEstimate(o);
  if (err) throw new Error('invalid estimate: ' + err);
  const N = n(o.monthlyCases), d = n(o.beforeMin100 - o.afterMin100), r = n(o.rateCents);
  // annual labor value G in cents = N x d/100 min x 1/60 h/min x r x 12 = N d r / 500
  const annualNum = N * d * r;
  const I = n(o.setupCents) + TWELVE * n(o.monthlyCents);
  const out: EstimateResult = {
    releasedHoursTenths: div(N * d, n(600)), // N x d / 6000 hours, in tenths
    monthlyLaborValueCents: div(annualNum, n(6000)),
    annualLaborValueCents: div(annualNum, n(500)),
    investmentCents: I,
    netCapacityCents: div(annualNum - n(500) * I, n(500)),
    capacityRoiTenths: I > ZERO ? div((annualNum - n(500) * I) * n(1000), n(500) * I) : null,
    monthlyCashNeededCents: (I + n(11)) / TWELVE, // rounded up to the cent
    laborConversionTenths: annualNum > ZERO && I > ZERO ? div(I * n(500) * n(1000), annualNum) : null,
    sensitivity: null,
  };
  if (annualNum > ZERO && I > ZERO) {
    out.sensitivity = SENSITIVITY.map((p) => {
      const num = p * annualNum - n(50000) * I; // (p/100 x G - I) x 50000
      return { pct: Number(p), netCents: div(num, n(50000)), roiTenths: div(num * n(1000), n(50000) * I) };
    });
  }
  return out;
}

/** Staff time goes up with AI: decided from the inputs, never from rounded hours. */
export function staffTimeUp(o: Pick<Estimate, 'beforeMin100' | 'afterMin100'>): boolean {
  return o.afterMin100 > o.beforeMin100;
}

// ---------------------------------------------------------------------------
// Planner (business case) outputs.

/** Monthly spending reduction bounds, signed cents (Rev 1.1 §6.3). */
export const REDUCTION_LIMIT = 10_000_000_000;
export const BPS_MAX = 10_000;

/** What one scenario carries into the maths. Blank reduction (null) = unknown, never zero. */
export interface ScenarioInput {
  estimate: Estimate;
  monthlyLaborReductionCents: number | null;
  /** Both or neither (checked by the schema). */
  acceptanceBeforeBps: number | null;
  acceptanceAfterBps: number | null;
}

export type Payback =
  | { kind: 'unknown' }
  | { kind: 'no_setup' }
  | { kind: 'not_recovered' }
  /** Months in tenths, interpolated in the crossing month; `month` is that month (1–12). */
  | { kind: 'months'; tenths: bigint; month: number };

export interface ScenarioResult extends EstimateResult {
  staffTimeUp: boolean;
  /** Year-one net cash: 12 x reduction - investment. Null when the reduction is unknown. */
  cashNetCents: bigint | null;
  /** (sum B - I) / I in tenths of a percent; null when unknown or I = 0. */
  cashRoiTenths: bigint | null;
  /** Cumulative balance at the end of months 0..12 (month 0 = -setup); null when cash is unknown. */
  cumulativeCents: bigint[] | null;
  payback: Payback;
  /** The reduction does not cover the monthly running cost. Null when unknown. */
  noOperatingSurplus: boolean | null;
  /** Cost per accepted case, whole population, in cents. Null without acceptance or with a 0% rate. */
  costPerAcceptedBeforeCents: bigint | null;
  costPerAcceptedProgramCents: bigint | null;
  /** Acceptance with AI is lower than before: a review warning even with positive cash. */
  qualityFalls: boolean;
}

/**
 * Payback (Rev 1.1 §5.3): the first crossing from negative to nonnegative that stays
 * nonnegative through month 12, interpolated within the crossing month under even cash flow.
 */
export function paybackOf(balances: bigint[] | null, setupCents: bigint): Payback {
  if (!balances) return { kind: 'unknown' };
  if (setupCents === ZERO && balances.every((b) => b >= ZERO)) return { kind: 'no_setup' };
  for (let m = 1; m < balances.length; m++) {
    const before = balances[m - 1], after = balances[m];
    if (before < ZERO && after >= ZERO && balances.slice(m).every((b) => b >= ZERO)) {
      const tenths = n(m - 1) * TEN + div(-before * TEN, after - before);
      return { kind: 'months', tenths, month: m };
    }
  }
  return { kind: 'not_recovered' };
}

/** One scenario of a business case. Throws on an invalid estimate. */
export function calculateScenario(s: ScenarioInput): ScenarioResult {
  const base = calculate(s.estimate);
  const e = s.estimate;
  const I = base.investmentCents;
  const S = n(e.setupCents), F = n(e.monthlyCents);

  const B = s.monthlyLaborReductionCents === null ? null : n(s.monthlyLaborReductionCents);
  const cashNetCents = B === null ? null : TWELVE * B - I;
  const cashRoiTenths = cashNetCents === null || I === ZERO ? null : div(cashNetCents * n(1000), I);
  const cumulativeCents = B === null ? null : Array.from({ length: 13 }, (_, m) => -S + n(m) * (B - F));

  // Forecast quality economics, simple mode (adoption 100%, so V = N): baseline cost
  // 12 N b r / 6000 against accepted 12 N accB / 10000; the program arm adds I.
  let before: bigint | null = null, program: bigint | null = null;
  const accB = s.acceptanceBeforeBps, accA = s.acceptanceAfterBps;
  if (accB !== null && accA !== null) {
    const N = n(e.monthlyCases), r = n(e.rateCents);
    if (accB > 0) before = div(N * n(e.beforeMin100) * r * n(10000), n(6000) * N * n(accB));
    if (accA > 0) program = div((N * n(e.afterMin100) * r + n(500) * I) * n(10000), n(6000) * N * n(accA));
  }

  return {
    ...base,
    staffTimeUp: staffTimeUp(e),
    cashNetCents,
    cashRoiTenths,
    cumulativeCents,
    payback: paybackOf(cumulativeCents, S),
    noOperatingSurplus: B === null ? null : B <= F,
    costPerAcceptedBeforeCents: before,
    costPerAcceptedProgramCents: program,
    qualityFalls: accB !== null && accA !== null && accA < accB,
  };
}
