import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { calculate, calculateScenario, checkEstimate, paybackOf, parseNumber, parseSignedMoney, staffTimeUp, type Estimate } from '@/lib/roi/calc';
import { money, moneyCents, tenths } from '@/lib/roi/format';

// T1 (Agent ROI MVP spec Rev 2.0 §11): the website's roi-v1 fixtures (copied from
// whiteroom-website test/fixtures/roi-v1.json) through the dashboard's calc.ts, to the cent,
// and the Rev 1.1 §5.4 planner fixtures: cash at $0/$3,750/$6,000/$7,500 reductions, and
// 95% vs 94% acceptance -> $10.53 vs $7.45.

interface Fixture { name: string; input: Estimate; expected: Record<string, unknown> }
const fixtures = JSON.parse(readFileSync(fileURLToPath(new URL('./fixtures/roi-v1.json', import.meta.url)), 'utf8')) as { contract: string; cases: Fixture[] };

/** bigints as numbers for comparison with the JSON (every fixture value is a safe integer). */
const plain = (v: unknown): unknown =>
  typeof v === 'bigint' ? Number(v) : Array.isArray(v) ? v.map(plain) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, plain(x)])) : v;

const CLAIMS = fixtures.cases[0].input;
const plan = (reduction: number | null, before: number | null = null, after: number | null = null) =>
  calculateScenario({ estimate: CLAIMS, monthlyLaborReductionCents: reduction, acceptanceBeforeBps: before, acceptanceAfterBps: after });

describe('roi-v1 public fixtures (T1)', () => {
  it('is the roi-v1 contract with every case', () => {
    expect(fixtures.contract).toBe('roi-v1');
    expect(fixtures.cases.length).toBeGreaterThanOrEqual(6);
  });
  for (const c of fixtures.cases) {
    it(c.name, () => {
      expect(checkEstimate(c.input)).toBeNull();
      expect(plain(calculate(c.input))).toEqual(c.expected);
    });
  }
  it('the planner keeps the public outputs identical', () => {
    for (const c of fixtures.cases) {
      const r = calculateScenario({ estimate: c.input, monthlyLaborReductionCents: null, acceptanceBeforeBps: null, acceptanceAfterBps: null });
      for (const [k, v] of Object.entries(c.expected)) expect(plain(r[k as keyof typeof r])).toEqual(v);
    }
  });
});

describe('Rev 1.1 §5.4 cash fixtures (T1, T3)', () => {
  it('blank reduction: cash unknown, never zero; payback unknown', () => {
    const r = plan(null);
    expect(r.cashNetCents).toBeNull();
    expect(r.cashRoiTenths).toBeNull();
    expect(r.cumulativeCents).toBeNull();
    expect(r.payback).toEqual({ kind: 'unknown' });
    expect(money(r.netCapacityCents, true)).toBe('+$108,000');
    expect(tenths(r.capacityRoiTenths!)).toBe('150.0');
  });
  it('$0 a month: −$72,000, −100.0%, no payback', () => {
    const r = plan(0);
    expect(money(r.cashNetCents!, true)).toBe('−$72,000');
    expect(tenths(r.cashRoiTenths!, true)).toBe('−100.0');
    expect(r.payback.kind).toBe('not_recovered');
  });
  it('$3,750 a month: −$27,000, −37.5%, no payback', () => {
    const r = plan(375000);
    expect(r.cashNetCents).toBe(BigInt(-2700000));
    expect(r.cashRoiTenths).toBe(BigInt(-375));
    expect(r.payback.kind).toBe('not_recovered');
  });
  it('$6,000 a month: $0, 0.0%, pays back in month 12', () => {
    const r = plan(600000);
    expect(r.cashNetCents).toBe(BigInt(0));
    expect(r.cashRoiTenths).toBe(BigInt(0));
    expect(r.payback).toEqual({ kind: 'months', tenths: BigInt(120), month: 12 });
  });
  it('$7,500 a month: +$18,000, +25.0%, pays back in month 6 (6.0)', () => {
    const r = plan(750000);
    expect(money(r.cashNetCents!, true)).toBe('+$18,000');
    expect(tenths(r.cashRoiTenths!, true)).toBe('+25.0');
    expect(r.payback).toEqual({ kind: 'months', tenths: BigInt(60), month: 6 });
    expect(r.cumulativeCents![0]).toBe(BigInt(-1800000));
    expect(r.cumulativeCents![12]).toBe(BigInt(1800000));
  });
  it('95% before vs 94% with AI: $10.53 vs $7.45 per accepted case, quality falls', () => {
    const r = plan(750000, 9500, 9400);
    expect(moneyCents(r.costPerAcceptedBeforeCents!)).toBe('$10.53');
    expect(moneyCents(r.costPerAcceptedProgramCents!)).toBe('$7.45');
    expect(r.qualityFalls).toBe(true);
    expect(plan(750000, 9400, 9400).qualityFalls).toBe(false);
  });
  it('a 0% acceptance gives no unit cost in that arm; none without rates', () => {
    const r = plan(null, 0, 9400);
    expect(r.costPerAcceptedBeforeCents).toBeNull();
    expect(r.costPerAcceptedProgramCents).not.toBeNull();
    expect(plan(null).costPerAcceptedProgramCents).toBeNull();
  });
  it('a negative reduction (spending rose) is kept signed', () => {
    const r = plan(-100000);
    expect(r.cashNetCents).toBe(BigInt(-12 * 100000 - 7200000));
    expect(r.noOperatingSurplus).toBe(true);
  });
  it('no setup and cash never below zero: "No setup to recover"', () => {
    const r = calculateScenario({ estimate: { ...CLAIMS, setupCents: 0 }, monthlyLaborReductionCents: 500000, acceptanceBeforeBps: null, acceptanceAfterBps: null });
    expect(r.payback).toEqual({ kind: 'no_setup' });
  });
});

describe('payback (Rev 1.1 §5.3)', () => {
  it('interpolates inside the crossing month: −$3,000 then +$4,000 net crosses 0.75 into it', () => {
    expect(paybackOf([BigInt(-300000), BigInt(100000)], BigInt(300000))).toEqual({ kind: 'months', tenths: BigInt(8), month: 1 });
  });
  it('takes only a durable crossing: one that dips below zero again is not payback', () => {
    const series = [-10, 5, -2, 4, 8].map((v) => BigInt(v * 100));
    expect(paybackOf(series, BigInt(1000))).toEqual({ kind: 'months', tenths: BigInt(23), month: 3 });
    expect(paybackOf([-10, 5, -2].map((v) => BigInt(v)), BigInt(10))).toEqual({ kind: 'not_recovered' });
  });
});

describe('inputs', () => {
  it('parseNumber matches the calculator, including no leading zero in a grouped number', () => {
    expect(parseNumber(' 3,000 ', 0)).toBe(3000);
    expect(parseNumber('$4,500.10', 2, true)).toBe(450010);
    expect(parseNumber('0.07', 2)).toBe(7);
    for (const s of ['', '-5', '1e3', '12.345', '1,00', '0,500', '01,000', '.5', '5.', '$5', '1 000']) expect(parseNumber(s, 2)).toBeNull();
    expect(parseNumber('$5', 2, true)).toBe(500);
  });
  it('parseSignedMoney reads a minus sign before the amount', () => {
    expect(parseSignedMoney('-$1,250.50')).toBe(-125050);
    expect(parseSignedMoney('−300')).toBe(-30000);
    expect(parseSignedMoney('0')).toBe(0);
    expect(parseSignedMoney('-0')).toBe(0);
    expect(parseSignedMoney('--5')).toBeNull();
  });
  it('staff time going up is decided from the inputs, not from rounded hours', () => {
    // One case, one hundredth of a minute more: rounds to 0.0 hours, but time still went up.
    const e: Estimate = { ...CLAIMS, monthlyCases: 1, beforeMin100: 1000, afterMin100: 1001 };
    expect(calculate(e).releasedHoursTenths).toBe(BigInt(0));
    expect(staffTimeUp(e)).toBe(true);
    expect(calculateScenario({ estimate: e, monthlyLaborReductionCents: null, acceptanceBeforeBps: null, acceptanceAfterBps: null }).staffTimeUp).toBe(true);
    expect(staffTimeUp({ beforeMin100: 600, afterMin100: 600 })).toBe(false);
  });
});
