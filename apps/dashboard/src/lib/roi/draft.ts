// The business case editor's text fields and their conversion to a checked scenario. Every
// number is typed as text and read with calc.ts's parsers (the calculator's rules); a blank
// spending reduction stays unknown, a typed 0 is zero. Pure, so the rules are tested alone.

import { BPS_MAX, FIELDS, parseNumber, parseSignedMoney, REDUCTION_LIMIT, type NumericKey, type Preset } from './calc';
import { wireText } from './format';
import { checkTitle, CONTROL, defaultTitle, type PlanDoc, type Scenario, type ScenarioKey, PLAN_SCHEMA, NOTES_MAX } from './plan';

export type TextKey = NumericKey | 'reduction' | 'accBefore' | 'accAfter';

export interface DraftScenario {
  key: ScenarioKey;
  preset: Preset;
  text: Record<TextKey, string>;
  notes: string;
}

export interface Draft {
  title: string;
  scenarios: DraftScenario[];
}

interface FieldSpec { label: string; decimals: 0 | 2; money: boolean; help: string; /** The plain explanation behind the ⓘ. */ explain: string; unit?: string; /** Blank reads as 0. */ optional?: true }

export const FIELD_SPECS: Record<NumericKey, FieldSpec> = {
  monthlyCases: { label: 'Cases per month', decimals: 0, money: false, help: 'Enter a whole number from 1 to 10,000,000.', explain: 'How many cases this work handles in a month, including the ones the agent hands back to people.' },
  beforeMin100: { label: 'Minutes per case today', decimals: 2, money: false, help: 'Enter minutes from 0 to 1,440, with up to two decimals.', explain: 'Time people spend on one case today, including fixing mistakes.', unit: 'min' },
  afterMin100: { label: 'Minutes per case with AI', decimals: 2, money: false, help: 'Enter minutes from 0 to 1,440, with up to two decimals.', explain: 'Time people still spend on one case with the agent: checking its work, fixing it and handling exceptions. It can be more than today.', unit: 'min' },
  rateCents: { label: 'Staff cost per hour', decimals: 2, money: true, help: 'Enter an amount from $0 to $10,000, with up to two decimals.', explain: 'What an hour of the people doing this work costs you: pay plus benefits and overhead, averaged.' },
  monthlyCents: { label: 'Running cost a month', decimals: 2, money: true, help: 'Enter an amount from $0 to $100,000,000, with up to two decimals.', explain: 'What the agent costs each month: AI model, hosting, tools, licences and the people who look after it.' },
  setupCents: { label: 'Setup cost', decimals: 2, money: true, help: 'Enter an amount from $0 to $1,000,000,000, with up to two decimals.', explain: 'One-time cost to get started: building, connecting, testing and training. Leave blank if there is none; blank counts as $0.', optional: true },
};

/** What the optional fields mean, behind their ⓘ. */
export const EXPLAIN = {
  reduction: 'Spending that will really go down because of the agent, like fewer contractors, less overtime or less outsourcing. Saved time is not money until a bill gets smaller. Leave blank if you don’t know yet.',
  acceptance: 'The share of cases that pass review without being redone, before and with the agent. Use the same rule for both. Used for cost per accepted case.',
  workflow: 'The kind of work. It only sets the default name.',
  name: 'Leave blank to use the workflow’s name.',
} as const;

export const REDUCTION_HELP = 'Enter an amount up to $100,000,000 either way, or leave it blank if unknown.';
export const ACCEPTANCE_HELP = 'Enter both rates as percents from 0 to 100, or leave both blank.';

const RANGE = Object.fromEntries(FIELDS.map(([k, min, max]) => [k, { min, max }])) as Record<NumericKey, { min: number; max: number }>;

export function draftFrom(s: Scenario): DraftScenario {
  const e = s.estimate;
  const text = {} as Record<TextKey, string>;
  for (const [k] of FIELDS) text[k] = wireText(e[k], FIELD_SPECS[k].decimals, FIELD_SPECS[k].money);
  text.reduction = s.monthlyLaborReductionCents === null ? '' : wireText(s.monthlyLaborReductionCents, 2, true);
  text.accBefore = s.acceptanceBeforeBps === null ? '' : wireText(s.acceptanceBeforeBps, 2);
  text.accAfter = s.acceptanceAfterBps === null ? '' : wireText(s.acceptanceAfterBps, 2);
  return { key: s.key, preset: e.preset, text, notes: s.notes };
}

/** A blank scenario: every field empty, cash and quality unknown. */
export function blankDraft(key: ScenarioKey = 'expected'): DraftScenario {
  const text = {} as Record<TextKey, string>;
  for (const [k] of FIELDS) text[k] = '';
  text.reduction = ''; text.accBefore = ''; text.accAfter = '';
  return { key, preset: 'custom', text, notes: '' };
}

export type ScenarioRead = { ok: true; scenario: Scenario } | { ok: false; errors: Partial<Record<TextKey | 'notes', string>> };

/** The draft's fields read as a scenario, or what's wrong with each field. A blank required field is incomplete; a blank setup cost is $0. */
export function readScenario(d: DraftScenario): ScenarioRead {
  const errors: Partial<Record<TextKey | 'notes', string>> = {};
  const nums = {} as Record<NumericKey, number>;
  for (const [k] of FIELDS) {
    const spec = FIELD_SPECS[k];
    const v = spec.optional && !d.text[k].trim() ? 0 : parseNumber(d.text[k], spec.decimals, spec.money);
    if (v === null || v < RANGE[k].min || v > RANGE[k].max) errors[k] = d.text[k].trim() ? spec.help : 'Enter a number.';
    else nums[k] = v;
  }
  let reduction: number | null = null;
  if (d.text.reduction.trim()) {
    const v = parseSignedMoney(d.text.reduction);
    if (v === null || Math.abs(v) > REDUCTION_LIMIT) errors.reduction = REDUCTION_HELP;
    else reduction = v;
  }
  const pct = (t: string) => {
    const v = parseNumber(t, 2);
    return v === null || v > BPS_MAX ? undefined : v;
  };
  const b = d.text.accBefore.trim(), a = d.text.accAfter.trim();
  let before: number | null = null, after: number | null = null;
  if (b || a) {
    const pb = b ? pct(b) : undefined, pa = a ? pct(a) : undefined;
    if (pb === undefined) errors.accBefore = ACCEPTANCE_HELP;
    if (pa === undefined) errors.accAfter = ACCEPTANCE_HELP;
    before = pb ?? null; after = pa ?? null;
  }
  if (d.notes.length > NOTES_MAX) errors.notes = `Keep notes to ${NOTES_MAX} characters.`;
  // The server's rule (plan.ts): a hidden character, usually pasted, can't be saved.
  else if (CONTROL.test(d.notes)) errors.notes = 'Notes have a hidden character that can’t be saved. Retype the pasted text.';
  if (Object.keys(errors).length) return { ok: false, errors };
  return {
    ok: true,
    scenario: {
      key: d.key,
      estimate: { version: 1, preset: d.preset, ...nums },
      monthlyLaborReductionCents: reduction,
      acceptanceBeforeBps: before,
      acceptanceAfterBps: after,
      notes: d.notes,
    },
  };
}

/** The name a plan saves under: the one typed, or the workflow's default when blank. */
export function draftTitle(d: Draft): string {
  return d.title.trim() || defaultTitle(d.scenarios[0]?.preset ?? 'custom');
}

/** The whole draft as a plan document, or null while any field or the title is invalid. */
export function readDraft(d: Draft): PlanDoc | null {
  const title = checkTitle(draftTitle(d));
  if (!title.ok) return null;
  const scenarios: Scenario[] = [];
  for (const s of d.scenarios) {
    const r = readScenario(s);
    if (!r.ok) return null;
    scenarios.push(r.scenario);
  }
  return { schemaVersion: PLAN_SCHEMA, title: title.value, scenarios };
}
