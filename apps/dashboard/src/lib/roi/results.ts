// A plan's results, computed from its scenarios with calc.ts: on the server for every
// response (never trusted from the client), and in the browser while editing.

import { calculateScenario, type ScenarioResult } from './calc';
import type { PlanDoc, ScenarioKey } from './plan';

/** One scenario's results on the wire: bigints as decimal strings (exact), nulls kept. */
export type WireResult = { [K in keyof ScenarioResult]: unknown };

export function scenarioResults(doc: Pick<PlanDoc, 'scenarios'>): Record<ScenarioKey, ScenarioResult | undefined> {
  const out: Record<ScenarioKey, ScenarioResult | undefined> = { expected: undefined, conservative: undefined, upside: undefined };
  for (const s of doc.scenarios) out[s.key] = calculateScenario(s);
  return out;
}

/** bigint -> string, everywhere in a result, for JSON. */
export function toWire(value: unknown): unknown {
  if (typeof value === 'bigint') return value.toString();
  if (Array.isArray(value)) return value.map(toWire);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, toWire(v)]));
  return value;
}

export type PlanTag = 'quality_falls' | 'pays_back' | 'falls_short' | 'plan_only';

export const TAG_LABEL: Record<PlanTag, string> = {
  quality_falls: 'Quality falls',
  pays_back: 'Pays back',
  falls_short: 'Falls short',
  plan_only: 'Plan only',
};

/** What the list shows for a plan: the Expected scenario's year-one cash (or unknown) and a tag. */
export interface PlanSummary {
  /** Year-one net cash in cents, as a string; null = "Cash unknown". */
  yearOneCashCents: string | null;
  capacityNetCents: string;
  tag: PlanTag;
}

export function summarize(doc: Pick<PlanDoc, 'scenarios'>): PlanSummary {
  const r = calculateScenario(doc.scenarios[0]);
  const tag: PlanTag = r.qualityFalls ? 'quality_falls'
    : r.cashNetCents === null ? 'plan_only'
    : r.cashNetCents >= BigInt(0) ? 'pays_back' : 'falls_short';
  return { yearOneCashCents: r.cashNetCents === null ? null : r.cashNetCents.toString(), capacityNetCents: r.netCapacityCents.toString(), tag };
}
