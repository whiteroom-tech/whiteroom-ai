import { describe, expect, it } from 'vitest';
import type { Estimate } from '@/lib/roi/calc';
import { actualsFailureText, failureText } from '@/lib/roi/client';
import { blankDraft, draftFrom, readDraft, readScenario } from '@/lib/roi/draft';
import { estimateFromJson, readFragment, toFragment } from '@/lib/roi/fragment';
import { checkPlanDoc, defaultTitle, planFromFile, scenarioFrom, type PlanDoc } from '@/lib/roi/plan';

// T2, T3 (Agent ROI MVP spec Rev 2.0 §11): the plan document is strict (unknown fields, wrong
// types, out of range, extra scenarios), the `#e=` fragment is checked and size-capped, and a
// blank spending reduction stays unknown while a typed 0 is zero.

const EST: Estimate = { version: 1, preset: 'claims', monthlyCases: 3000, beforeMin100: 1200, afterMin100: 600, rateCents: 5000, monthlyCents: 450000, setupCents: 1800000 };
const DOC: PlanDoc = { schemaVersion: 'roi-plan-v1', title: 'Claims intake pilot', scenarios: [{ ...scenarioFrom(EST), monthlyLaborReductionCents: 750000, acceptanceBeforeBps: 9500, acceptanceAfterBps: 9400 }] };
const withScenario = (patch: Record<string, unknown>) => ({ ...DOC, scenarios: [{ ...DOC.scenarios[0], ...patch }] });
const field = (raw: unknown, extra: string[] = []) => { const r = checkPlanDoc(raw, extra); return r.ok ? null : r.field; };

describe('plan document (T2)', () => {
  it('accepts a good plan and up to three distinct scenarios, Expected first', () => {
    expect(field(DOC)).toBeNull();
    const three = { ...DOC, scenarios: [DOC.scenarios[0], { ...DOC.scenarios[0], key: 'conservative' }, { ...DOC.scenarios[0], key: 'upside' }] };
    expect(field(three)).toBeNull();
  });
  it('refuses unknown fields at every level, naming only the field', () => {
    expect(field({ ...DOC, owner: 'u2' })).toBe('owner');
    expect(field(withScenario({ adoptionBps: 10000 }))).toBe('scenarios[0].adoptionBps');
    expect(field(withScenario({ estimate: { ...EST, extra: 1 } }))).toBe('scenarios[0].estimate');
    expect(field({ ...DOC, revision: 2 })).toBe('revision');
    expect(field({ ...DOC, revision: 2 }, ['revision'])).toBeNull();
  });
  it('refuses empty, zero, over-range and wrong-type values', () => {
    expect(field({ ...DOC, title: '  ' })).toBe('title');
    expect(field({ ...DOC, title: 'x'.repeat(81) })).toBe('title');
    expect(field({ ...DOC, scenarios: [] })).toBe('scenarios');
    expect(field(withScenario({ estimate: { ...EST, monthlyCases: 0 } }))).toBe('scenarios[0].estimate.monthlyCases');
    expect(field(withScenario({ estimate: { ...EST, afterMin100: 144001 } }))).toBe('scenarios[0].estimate.afterMin100');
    expect(field(withScenario({ estimate: { ...EST, rateCents: '5000' } }))).toBe('scenarios[0].estimate.rateCents');
    expect(field(withScenario({ monthlyLaborReductionCents: 10_000_000_001 }))).toBe('scenarios[0].monthlyLaborReductionCents');
    expect(field(withScenario({ monthlyLaborReductionCents: 1.5 }))).toBe('scenarios[0].monthlyLaborReductionCents');
    expect(field(withScenario({ acceptanceBeforeBps: 10001 }))).toBe('scenarios[0].acceptanceBeforeBps');
    expect(field(withScenario({ notes: 'x'.repeat(501) }))).toBe('scenarios[0].notes');
    expect(field(withScenario({ notes: 'bell\u0007' }))).toBe('scenarios[0].notes');
  });
  it('acceptance is both or neither', () => {
    expect(field(withScenario({ acceptanceAfterBps: null }))).toBe('scenarios[0].acceptanceAfterBps');
    expect(field(withScenario({ acceptanceBeforeBps: null, acceptanceAfterBps: null }))).toBeNull();
  });
  it('no more than three scenarios, no duplicate keys, Expected first', () => {
    const s = DOC.scenarios[0];
    expect(field({ ...DOC, scenarios: [s, s] })).toBe('scenarios[1].key');
    expect(field({ ...DOC, scenarios: [{ ...s, key: 'upside' }] })).toBe('scenarios[0].key');
    expect(field({ ...DOC, scenarios: [s, { ...s, key: 'conservative' }, { ...s, key: 'upside' }, { ...s, key: 'upside' }] })).toBe('scenarios');
  });
  it('a file is the calculator estimate or a downloaded plan, nothing else', () => {
    const fromEstimate = planFromFile(EST);
    expect(fromEstimate.ok && fromEstimate.value.scenarios[0].monthlyLaborReductionCents).toBeNull();
    expect(planFromFile(DOC).ok).toBe(true);
    expect(planFromFile({ ...EST, extra: 1 })).toEqual({ ok: false, field: 'file' });
    expect(planFromFile([1, 2])).toEqual({ ok: false, field: 'file' });
  });
});

describe('#e= fragment (§4)', () => {
  it('reads a good fragment, as the website writes it', () => {
    expect(readFragment('#e=' + toFragment(EST))).toEqual({ kind: 'estimate', estimate: EST });
  });
  it('ignores a hash without e=', () => {
    expect(readFragment('')).toEqual({ kind: 'none' });
    expect(readFragment('#top')).toEqual({ kind: 'none' });
  });
  it('refuses bad base64, bad JSON and an object that is not the eight keys', () => {
    expect(readFragment('#e=***')).toEqual({ kind: 'bad' });
    expect(readFragment('#e=' + Buffer.from('{nope').toString('base64url'))).toEqual({ kind: 'bad' });
    expect(readFragment('#e=' + Buffer.from(JSON.stringify({ ...EST, extra: 1 })).toString('base64url'))).toEqual({ kind: 'bad' });
    expect(readFragment('#e=' + Buffer.from(JSON.stringify({ ...EST, monthlyCases: -1 })).toString('base64url'))).toEqual({ kind: 'bad' });
  });
  it('refuses an oversize fragment (over 2 KiB of JSON) before parsing it', () => {
    const big = Buffer.from(JSON.stringify({ ...EST, pad: 'x'.repeat(2100) })).toString('base64url');
    expect(readFragment('#e=' + big)).toEqual({ kind: 'too_large' });
    expect(estimateFromJson(JSON.stringify(EST) + ' '.repeat(2100))).toBeNull();
  });
});

describe('editor fields (T3)', () => {
  it('a blank spending reduction is unknown; a typed 0 is zero', () => {
    const d = draftFrom(scenarioFrom(EST));
    const blank = readScenario({ ...d, text: { ...d.text, reduction: '' } });
    const zero = readScenario({ ...d, text: { ...d.text, reduction: '0' } });
    expect(blank.ok && blank.scenario.monthlyLaborReductionCents).toBeNull();
    expect(zero.ok && zero.scenario.monthlyLaborReductionCents).toBe(0);
  });
  it('round-trips a saved scenario through its text fields', () => {
    const s = DOC.scenarios[0];
    const back = readScenario(draftFrom(s));
    expect(back).toEqual({ ok: true, scenario: s });
    expect(draftFrom(s).text).toMatchObject({ monthlyCents: '4,500', beforeMin100: '12', accBefore: '95', reduction: '7,500' });
  });
  it('marks empty, out-of-range and half-entered acceptance; no plan until fixed', () => {
    const r = readScenario(blankDraft());
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.monthlyCases).toBe('Enter a number.');
    const d = draftFrom(scenarioFrom(EST));
    const half = readScenario({ ...d, text: { ...d.text, accBefore: '95', accAfter: '' } });
    expect(!half.ok && half.errors.accAfter).toBeTruthy();
    const over = readScenario({ ...d, text: { ...d.text, accBefore: '101', accAfter: '90' } });
    expect(!over.ok && over.errors.accBefore).toBeTruthy();
    // A blank name saves under the workflow's default name.
    expect(readDraft({ title: '', scenarios: [d] })?.title).toBe(defaultTitle(EST.preset));
    expect(readDraft({ title: 'Plan', scenarios: [d] })?.scenarios[0].estimate).toEqual(EST);
  });
  it('only the five numbers are needed: a blank setup cost is $0, the rest stay unknown', () => {
    const d = draftFrom(scenarioFrom(EST));
    const r = readScenario({ ...d, text: { ...d.text, setupCents: '', reduction: '', accBefore: '', accAfter: '' } });
    expect(r.ok && r.scenario.estimate.setupCents).toBe(0);
    expect(r.ok && r.scenario.monthlyLaborReductionCents).toBeNull();
    for (const k of ['monthlyCases', 'beforeMin100', 'afterMin100', 'rateCents', 'monthlyCents'] as const) {
      const miss = readScenario({ ...d, text: { ...d.text, [k]: '' } });
      expect(!miss.ok && miss.errors[k]).toBe('Enter a number.');
    }
  });
  it('a pasted control character in notes is caught here, as the server would refuse it', () => {
    const d = draftFrom(scenarioFrom(EST));
    const r = readScenario({ ...d, notes: 'pasted\u0007text' });
    expect(!r.ok && r.errors.notes).toMatch(/hidden character/);
    expect(readDraft({ title: 'Plan', scenarios: [{ ...d, notes: 'pasted\u0007text' }] })).toBeNull();
    // Tabs and new lines are fine, as on the server.
    expect(readScenario({ ...d, notes: 'line one\n\tline two' }).ok).toBe(true);
  });
});

describe('failure messages are plain', () => {
  const invalid = (field: string | null) => failureText({ status: 422, code: 'invalid', field });
  it('a refused field is named in words, never by its path', () => {
    expect(invalid('scenarios[0].notes')).toBe('Check the notes and try again.');
    expect(invalid('scenarios[1].estimate.monthlyCases')).toBe('Check cases per month and try again.');
    expect(invalid('title')).toBe('Check the title and try again.');
    expect(invalid('humanSeconds')).toBe('Check human hours and try again.');
    for (const f of ['scenarios[0].estimate', 'schemaVersion', 'constructor', null]) {
      expect(invalid(f)).toBe('Some numbers could not be read. Check them and try again.');
    }
  });
  it('the plan limit says the real limit', () => {
    expect(failureText({ status: 409, code: 'plan_limit', field: null })).toMatch(/^You have 20 business cases/);
  });
  it('actuals: their own words for a read and a save', () => {
    const r = (code: string) => ({ status: 500, code, field: null });
    expect(actualsFailureText(r('error'), 'read')).toBe('Couldn’t read this from WhiteRoom. Try again.');
    expect(actualsFailureText(r('error'), 'save')).toBe('Could not save. Try again.');
    expect(actualsFailureText(r('unauthenticated'), 'read')).toBe('Your session ended. Sign in again.');
    expect(actualsFailureText(r('unauthenticated'), 'save')).toBe('Your session ended. Sign in again, then save.');
    expect(actualsFailureText(r('too_large'), 'save')).toBe('This is too large to save.');
    expect(actualsFailureText(r('too_large'), 'save')).not.toMatch(/notes/);
    expect(actualsFailureText({ status: 422, code: 'invalid', field: 'cases' }, 'save')).toBe('Check cases handled and try again.');
  });
});
