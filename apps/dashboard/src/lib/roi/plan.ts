// A saved business case, `roi-plan-v1` (Agent ROI MVP spec Rev 2.0 §5, §8; Rev 1.1 §6.3
// minus the parked fields). Strict: unknown fields, wrong types and out-of-range values are
// refused with the path of the first bad field, never the value. Scalars only: no 12-month
// series, adoption, role or path mix, other cash or margin in the MVP. Pure, so the browser
// checks a file or fragment with the same rules the server applies on save.

import { BPS_MAX, checkEstimate, REDUCTION_LIMIT, type Estimate, type Preset } from './calc';

export const PLAN_SCHEMA = 'roi-plan-v1';
export const SCENARIO_KEYS = ['expected', 'conservative', 'upside'] as const;
export type ScenarioKey = (typeof SCENARIO_KEYS)[number];

export const TITLE_MAX = 80;
export const NOTES_MAX = 500;
export const MAX_SCENARIOS = 3;
export const MAX_PLANS_PER_USER = 20;
/** The `#e=` transfer: the JSON of the eight-key estimate, at most this many bytes. */
export const FRAGMENT_MAX_BYTES = 2048;
/** A plan body on the wire: three scenarios with full notes fit well inside. */
export const PLAN_BODY_MAX_BYTES = 16 * 1024;

export interface Scenario {
  key: ScenarioKey;
  estimate: Estimate;
  /** Signed cents a month; null = unknown (blank), never read as zero. */
  monthlyLaborReductionCents: number | null;
  /** Basis points 0–10,000, both or neither. */
  acceptanceBeforeBps: number | null;
  acceptanceAfterBps: number | null;
  /** Plain text, up to 500 characters. */
  notes: string;
}

/** What a client sends to create or save a plan. */
export interface PlanDoc {
  schemaVersion: typeof PLAN_SCHEMA;
  title: string;
  scenarios: Scenario[];
}

export type Checked<T> = { ok: true; value: T } | { ok: false; field: string };

const SCENARIO_FIELDS = ['key', 'estimate', 'monthlyLaborReductionCents', 'acceptanceBeforeBps', 'acceptanceAfterBps', 'notes'] as const;
const DOC_FIELDS = ['schemaVersion', 'title', 'scenarios'] as const;

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const onlyKeys = (o: Record<string, unknown>, allowed: readonly string[]) => Object.keys(o).find((k) => !allowed.includes(k));
const isInt = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v);
/** Control characters other than tab and newline; text is shown as text, so markup is harmless, but these never belong. */
export const CONTROL = /[\u0000-\u0008\u000b-\u001f\u007f]/;
/** Every control character: a title is one line. */
const ANY_CONTROL = /[\u0000-\u001f\u007f]/;

/** A plan title: trimmed, 1–80 characters, one line. */
export function checkTitle(raw: unknown): Checked<string> {
  if (typeof raw !== 'string') return { ok: false, field: 'title' };
  const t = raw.trim();
  if (t.length < 1 || t.length > TITLE_MAX || ANY_CONTROL.test(t)) return { ok: false, field: 'title' };
  return { ok: true, value: t };
}

export function checkScenario(raw: unknown, path: string): Checked<Scenario> {
  if (!isRecord(raw)) return { ok: false, field: path };
  const extra = onlyKeys(raw, SCENARIO_FIELDS);
  if (extra !== undefined) return { ok: false, field: `${path}.${extra}` };
  for (const k of SCENARIO_FIELDS) if (!(k in raw)) return { ok: false, field: `${path}.${k}` };
  if (!SCENARIO_KEYS.includes(raw.key as ScenarioKey)) return { ok: false, field: `${path}.key` };
  const bad = checkEstimate(raw.estimate);
  if (bad) {
    const fieldy = bad === 'not an object' || bad === 'wrong fields' ? '' : `.${bad}`;
    return { ok: false, field: `${path}.estimate${fieldy}` };
  }
  const red = raw.monthlyLaborReductionCents;
  if (red !== null && (!isInt(red) || red < -REDUCTION_LIMIT || red > REDUCTION_LIMIT)) return { ok: false, field: `${path}.monthlyLaborReductionCents` };
  const before = raw.acceptanceBeforeBps, after = raw.acceptanceAfterBps;
  const bps = (v: unknown) => v === null || (isInt(v) && v >= 0 && v <= BPS_MAX);
  if (!bps(before)) return { ok: false, field: `${path}.acceptanceBeforeBps` };
  if (!bps(after) || (before === null) !== (after === null)) return { ok: false, field: `${path}.acceptanceAfterBps` };
  const notes = raw.notes;
  if (typeof notes !== 'string' || notes.length > NOTES_MAX || CONTROL.test(notes)) return { ok: false, field: `${path}.notes` };
  return {
    ok: true,
    value: {
      key: raw.key as ScenarioKey,
      estimate: { ...(raw.estimate as Estimate) },
      monthlyLaborReductionCents: red as number | null,
      acceptanceBeforeBps: before as number | null,
      acceptanceAfterBps: after as number | null,
      notes,
    },
  };
}

/**
 * A whole plan: schema, title and one to three scenarios with distinct keys, Expected first.
 * `extraAllowed` names top-level keys the caller handles itself (PUT's `revision`).
 */
export function checkPlanDoc(raw: unknown, extraAllowed: readonly string[] = []): Checked<PlanDoc> {
  if (!isRecord(raw)) return { ok: false, field: '' };
  const extra = onlyKeys(raw, [...DOC_FIELDS, ...extraAllowed]);
  if (extra !== undefined) return { ok: false, field: extra };
  if (raw.schemaVersion !== PLAN_SCHEMA) return { ok: false, field: 'schemaVersion' };
  const title = checkTitle(raw.title);
  if (!title.ok) return title;
  const list = raw.scenarios;
  if (!Array.isArray(list) || list.length < 1 || list.length > MAX_SCENARIOS) return { ok: false, field: 'scenarios' };
  const scenarios: Scenario[] = [];
  for (let i = 0; i < list.length; i++) {
    const s = checkScenario(list[i], `scenarios[${i}]`);
    if (!s.ok) return s;
    if (scenarios.some((x) => x.key === s.value.key)) return { ok: false, field: `scenarios[${i}].key` };
    scenarios.push(s.value);
  }
  if (scenarios[0].key !== 'expected') return { ok: false, field: 'scenarios[0].key' };
  return { ok: true, value: { schemaVersion: PLAN_SCHEMA, title: title.value, scenarios } };
}

/** The workflow column: the Expected scenario's preset. */
export function workflowOf(doc: Pick<PlanDoc, 'scenarios'>): Preset {
  return doc.scenarios[0].estimate.preset;
}

export const WORKFLOW_LABEL: Record<Preset, string> = {
  claims: 'Claims',
  client_service: 'Client service',
  support: 'Support',
  custom: 'Custom',
};

export const SCENARIO_LABEL: Record<ScenarioKey, string> = {
  expected: 'Expected',
  conservative: 'Conservative',
  upside: 'Upside',
};

/** A new scenario from an estimate: cash and quality unknown until entered. */
export function scenarioFrom(estimate: Estimate, key: ScenarioKey = 'expected'): Scenario {
  return { key, estimate: { ...estimate }, monthlyLaborReductionCents: null, acceptanceBeforeBps: null, acceptanceAfterBps: null, notes: '' };
}

/** The default title for an estimate's plan, e.g. "Claims business case". */
export function defaultTitle(preset: Preset): string {
  return preset === 'custom' ? 'My business case' : `${WORKFLOW_LABEL[preset]} business case`;
}

/**
 * A file someone imports: the calculator's eight-key estimate, or a business case this page
 * downloaded (`roi-plan-v1`). Either becomes a plan document; anything else is refused.
 */
export function planFromFile(raw: unknown): Checked<PlanDoc> {
  if (isRecord(raw) && raw.schemaVersion === PLAN_SCHEMA) return checkPlanDoc(raw);
  const bad = checkEstimate(raw);
  if (bad) return { ok: false, field: 'file' };
  const estimate = raw as unknown as Estimate;
  return { ok: true, value: { schemaVersion: PLAN_SCHEMA, title: defaultTitle(estimate.preset), scenarios: [scenarioFrom(estimate)] } };
}
