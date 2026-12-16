import { describe, expect, it } from 'vitest';
import {
  actualsReport, checkMonthEntry, coveredLabel, isCompletedMonth, lastCompletedMonth, linkedLine,
  monthLabel, monthWindow, parseMonth, partialText, recordableMonths, type MonthRecord,
} from '@/lib/roi/actuals';
import { scenarioFrom, type Scenario } from '@/lib/roi/plan';

// Monthly actuals maths (Agent ROI MVP spec Rev 2.0 §6): months, the strict month entry, the
// report against the frozen forecast, the lead line's order, and the Performance row's line.
// Worked by hand: the plan's $7.45 per accepted case is the spec's own example.

const EST = { version: 1, preset: 'claims', monthlyCases: 3000, beforeMin100: 1200, afterMin100: 600, rateCents: 5000, monthlyCents: 450000, setupCents: 1800000 } as const;
const PLAN: Scenario = { ...scenarioFrom({ ...EST }), monthlyLaborReductionCents: 750000, acceptanceBeforeBps: 9400, acceptanceAfterBps: 9400 };
// 300 human hours, $61.20 of model cost, $4,438.80 other, $7,000 of spending that fell.
const NOV: MonthRecord = { month: '2026-11', agentCostMicros: BigInt(61_200_000), costPartial: null, cases: 3000, accepted: 2820, humanSeconds: 1_080_000, otherCostCents: 443_880, spendReductionCents: 700_000 };
const ENTRY = { cases: 3000, accepted: 2820, humanSeconds: 1_080_000, otherCostCents: 443_880, spendReductionCents: 700_000 };
const DEC_15 = Date.UTC(2026, 11, 15, 12);

describe('months', () => {
  it('from the 1st, the previous calendar month; January goes back a year', () => {
    expect(lastCompletedMonth(DEC_15)).toBe('2026-11');
    expect(lastCompletedMonth(Date.UTC(2026, 11, 1, 0, 0, 1))).toBe('2026-11');
    expect(lastCompletedMonth(Date.UTC(2026, 10, 30, 23, 59))).toBe('2026-10');
    expect(lastCompletedMonth(Date.UTC(2027, 0, 3))).toBe('2026-12');
  });
  it('only an ended, well-formed month can be recorded', () => {
    expect(isCompletedMonth('2026-11', DEC_15)).toBe(true);
    expect(isCompletedMonth('2025-04', DEC_15)).toBe(true);
    for (const bad of ['2026-12', '2027-01', '2026-13', '2026-1', '26-11', '2019-12', '2026-11-01', '', null, 202611]) {
      expect(isCompletedMonth(bad, DEC_15)).toBe(false);
    }
  });
  it('a month is its UTC calendar month', () => {
    expect(monthWindow('2026-11')).toEqual({ from: new Date('2026-11-01T00:00:00Z'), to: new Date('2026-12-01T00:00:00Z') });
    expect(monthWindow('2026-12').to).toEqual(new Date('2027-01-01T00:00:00Z'));
    expect(parseMonth('2026-02')).toEqual({ year: 2026, month: 2 });
  });
  it('labels and the record form’s months', () => {
    expect(monthLabel('2026-11')).toBe('Nov');
    expect(monthLabel('2026-11', true)).toBe('Nov 2026');
    expect(recordableMonths(Date.UTC(2027, 1, 2), 4)).toEqual(['2027-01', '2026-12', '2026-11', '2026-10']);
    expect(coveredLabel(['2026-11'])).toBe('Nov 2026');
    expect(coveredLabel(['2026-11', '2026-09', '2026-10'])).toBe('Sep–Nov 2026 · 3 months');
    // A missing month: never shown as a continuous range.
    expect(coveredLabel(['2026-11', '2026-09'])).toBe('Sep–Nov 2026 · 2 of 3 months');
    expect(coveredLabel(['2026-01', '2026-06', '2026-12'])).toBe('Jan–Dec 2026 · 3 of 12 months');
  });
});

describe('the month entry is checked strictly', () => {
  it('accepts a full entry, and blanks as null', () => {
    expect(checkMonthEntry(ENTRY)).toEqual({ ok: true, value: ENTRY });
    expect(checkMonthEntry({ ...ENTRY, accepted: null, spendReductionCents: null })).toMatchObject({ ok: true, value: { accepted: null, spendReductionCents: null } });
    expect(checkMonthEntry({ ...ENTRY, spendReductionCents: -50_000 })).toMatchObject({ ok: true });
  });
  it('refuses unknown fields (a client agent cost included), missing ones and bad values, naming only the field', () => {
    expect(checkMonthEntry({ ...ENTRY, agentCostMicros: 1 })).toEqual({ ok: false, field: 'agentCostMicros' });
    const { cases: _c, ...noCases } = ENTRY;
    expect(checkMonthEntry(noCases)).toEqual({ ok: false, field: 'cases' });
    expect(checkMonthEntry({ ...ENTRY, cases: -1 })).toEqual({ ok: false, field: 'cases' });
    expect(checkMonthEntry({ ...ENTRY, cases: 1.5 })).toEqual({ ok: false, field: 'cases' });
    expect(checkMonthEntry({ ...ENTRY, accepted: 3001 })).toEqual({ ok: false, field: 'accepted' });
    expect(checkMonthEntry({ ...ENTRY, humanSeconds: '1080000' })).toEqual({ ok: false, field: 'humanSeconds' });
    expect(checkMonthEntry({ ...ENTRY, otherCostCents: -1 })).toEqual({ ok: false, field: 'otherCostCents' });
    expect(checkMonthEntry({ ...ENTRY, spendReductionCents: 1e11 })).toEqual({ ok: false, field: 'spendReductionCents' });
    expect(checkMonthEntry([])).toEqual({ ok: false, field: '' });
  });
});

describe('the report', () => {
  it('one month against the plan, to the cent', () => {
    const r = actualsReport(PLAN, [NOV]);
    expect(r.rows).toHaveLength(1);
    const { forecast: f, actual: a } = r.rows[0];
    // Plan: 3,000 cases, 6 min, 300 h released, $7.45 per accepted case, 94%, +$1,500 a month.
    expect(f).toEqual({ cases: BigInt(3000), minutesPerCase: BigInt(600), hoursReleased: BigInt(3000), costPerAcceptedCents: BigInt(745), acceptanceBps: BigInt(9400), netCashCents: BigInt(150_000) });
    // Actual: 300 h over 3,000 cases is 6 min; (12 x 3,000 - 300 x 60) / 60 = 300 h released;
    // ($15,000 labor + $61.20 + $4,438.80 + $1,500 setup/12) / 2,820 = $7.45; 94%;
    // $7,000 - ($61.20 + $4,438.80 + $1,500) = +$1,000.
    expect(a).toEqual({ cases: BigInt(3000), minutesPerCase: BigInt(600), hoursReleased: BigInt(3000), costPerAcceptedCents: BigInt(745), acceptanceBps: BigInt(9400), netCashCents: BigInt(100_000) });
    expect(r.ytd).toMatchObject({ label: 'Nov 2026', months: 1 });
    expect(r.lead).toEqual({ kind: 'behind', text: 'Behind plan by $500, Nov 2026.' });
  });
  it('year to date: the newest month’s calendar year, summed, never annualized', () => {
    const r = actualsReport(PLAN, [NOV, { ...NOV, month: '2026-10', spendReductionCents: 900_000 }, { ...NOV, month: '2025-12' }]);
    expect(r.rows.map((x) => x.month)).toEqual(['2026-11', '2026-10', '2025-12']);
    expect(r.ytd!.label).toBe('Oct–Nov 2026 · 2 months');
    expect(r.ytd!.forecast.cases).toBe(BigInt(6000));
    expect(r.ytd!.forecast.netCashCents).toBe(BigInt(300_000));
    expect(r.ytd!.actual.cases).toBe(BigInt(6000));
    expect(r.ytd!.actual.netCashCents).toBe(BigInt(400_000));
    expect(r.lead).toEqual({ kind: 'ahead', text: 'Ahead of plan by $1,000, Oct–Nov 2026 · 2 months.' });
  });
  it('missing numbers stay unknown, never $0', () => {
    const r = actualsReport(PLAN, [{ ...NOV, accepted: null, spendReductionCents: null }]);
    expect(r.rows[0].actual.costPerAcceptedCents).toBeNull();
    expect(r.rows[0].actual.acceptanceBps).toBeNull();
    expect(r.rows[0].actual.netCashCents).toBeNull();
    // One blank month makes the year's cash unknown too.
    const y = actualsReport(PLAN, [NOV, { ...NOV, month: '2026-10', spendReductionCents: null }]);
    expect(y.ytd!.actual.netCashCents).toBeNull();
    expect(y.lead!.kind).toBe('cash_unknown');
    // No cases: no minutes per case.
    expect(actualsReport(PLAN, [{ ...NOV, cases: 0, accepted: 0, humanSeconds: 0 }]).rows[0].actual).toMatchObject({ minutesPerCase: null, costPerAcceptedCents: null, acceptanceBps: null });
  });
  it('staff time that went up shows as negative hours released', () => {
    expect(actualsReport(PLAN, [{ ...NOV, humanSeconds: 3_000_000 }]).rows[0].actual.hoursReleased).toBe(BigInt(-2333));
  });
  it('nothing recorded: no rows, no lead', () => {
    expect(actualsReport(PLAN, [])).toEqual({ rows: [], ytd: null, lead: null });
  });
});

describe('the lead line, first that applies', () => {
  const lead = (months: MonthRecord[], plan: Scenario = PLAN) => actualsReport(plan, months).lead;
  it('1. acceptance below plan or below before: quality fell, over everything else', () => {
    const fell = { ...NOV, accepted: 2800, costPartial: { unpriced: true, dropped: false, retention: false }, spendReductionCents: null };
    expect(lead([fell])).toEqual({ kind: 'quality', text: 'Quality fell. Review before expanding.' });
    // Below "before" even when it meets the plan's own (lower) rate.
    expect(lead([{ ...NOV, accepted: 2805 }], { ...PLAN, acceptanceAfterBps: 9300, acceptanceBeforeBps: 9400 })!.kind).toBe('quality');
    // Not entered: quality can't be judged, so it doesn't lead.
    expect(lead([{ ...NOV, accepted: null }])!.kind).not.toBe('quality');
  });
  it('2. partial agent cost', () => {
    expect(lead([{ ...NOV, accepted: 2850, costPartial: { unpriced: false, dropped: true, retention: false }, spendReductionCents: null }]))
      .toEqual({ kind: 'partial', text: 'Agent cost is partial for Nov.' });
    // An older partial month in the year-to-date figure leads too, named.
    const part = { unpriced: true, dropped: false, retention: false };
    const r = actualsReport(PLAN, [NOV, { ...NOV, month: '2026-10', costPartial: part }, { ...NOV, month: '2026-09', costPartial: part }]);
    expect(r.lead).toEqual({ kind: 'partial', text: 'Agent cost is partial for Sep and Oct.' });
    expect(r.ytd).toMatchObject({ partialMonths: ['2026-09', '2026-10'], acceptedEntered: true });
    // Last year's partial month isn't in this year's figure.
    expect(lead([NOV, { ...NOV, month: '2025-12', costPartial: part }])!.kind).toBe('behind');
  });
  it('3. cash unknown', () => {
    expect(lead([{ ...NOV, accepted: 2850, spendReductionCents: null }]))
      .toEqual({ kind: 'cash_unknown', text: 'Operational result only. Enter the spending change to see cash ROI.' });
  });
  it('4. ahead, behind or on plan by the amount; a plan with no cash estimate says so', () => {
    expect(lead([{ ...NOV, spendReductionCents: 750_000 }])).toEqual({ kind: 'on_plan', text: 'On plan, Nov 2026.' });
    expect(lead([NOV], { ...PLAN, monthlyLaborReductionCents: null }))
      .toEqual({ kind: 'no_forecast', text: 'Net cash +$1,000, Nov 2026. The plan has no cash estimate to compare with.' });
  });
});

describe('completeness and defaults', () => {
  it('says what a partial cost leaves out', () => {
    expect(partialText({ unpriced: true, dropped: true, retention: true }))
      .toBe('Partial: some calls had no price, some calls were dropped before they were recorded, part of the month is older than the fleet’s history');
  });
});

describe('the Performance row’s line for a linked fleet', () => {
  it('recorded: cost per accepted case against the plan (the spec’s example)', () => {
    expect(linkedLine(PLAN, '2026-11', NOV)).toEqual({ line: 'Nov: $7.45 per accepted case (plan $7.45)', tag: null });
  });
  it('not recorded yet', () => {
    expect(linkedLine(PLAN, '2026-11', null)).toEqual({ line: 'Nov not recorded yet', tag: null });
  });
  it('quality fell, then partial, lead; no accepted count: unknown, never $0', () => {
    expect(linkedLine(PLAN, '2026-11', { ...NOV, accepted: 2700 })).toEqual({ line: 'Nov: quality fell. Review before expanding.', tag: 'review_quality' });
    expect(linkedLine(PLAN, '2026-11', { ...NOV, costPartial: { unpriced: true, dropped: false, retention: false } }).line).toBe('Nov: agent cost is partial');
    expect(linkedLine(PLAN, '2026-11', { ...NOV, accepted: null }).line).toBe('Nov: cost per accepted case unknown');
    expect(linkedLine({ ...PLAN, acceptanceBeforeBps: null, acceptanceAfterBps: null }, '2026-11', NOV).line).toBe('Nov: $7.45 per accepted case (plan not set)');
  });
});
