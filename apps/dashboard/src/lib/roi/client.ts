// The planner's calls from the browser to /api/roi/plans. Plain fetch, same origin, no
// analytics. Answers are reduced to what the page acts on; a network failure is 'network'.

import type { CostPartial, MonthEntry, MonthWire } from './actuals';
import { FIELD_SPECS } from './draft';
import { MAX_PLANS_PER_USER, type PlanDoc, type Scenario } from './plan';

export interface PlanWire {
  id: string;
  title: string;
  workflow: string;
  revision: number;
  createdAt: string;
  updatedAt: string;
  scenarios: Scenario[];
}

export type ApiResult<T> =
  | { ok: true; value: T }
  | { ok: false; status: number; code: string; field: string | null; revision?: number };

const BASE = '/api/roi/plans';

async function call<T>(url: string, init: RequestInit): Promise<ApiResult<T>> {
  let res: Response;
  try {
    res = await fetch(url, { ...init, cache: 'no-store', headers: init.body ? { 'Content-Type': 'application/json' } : undefined });
  } catch {
    return { ok: false, status: 0, code: 'network', field: null };
  }
  if (res.status === 204) return { ok: true, value: undefined as T };
  const body = await res.json().catch(() => null) as Record<string, unknown> | null;
  if (res.ok && body) return { ok: true, value: body as T };
  return {
    ok: false, status: res.status,
    code: typeof body?.code === 'string' ? body.code : 'error',
    field: typeof body?.field === 'string' ? body.field : null,
    revision: typeof body?.revision === 'number' ? body.revision : undefined,
  };
}

export const createPlanApi = (doc: PlanDoc) => call<PlanWire>(BASE, { method: 'POST', body: JSON.stringify(doc) });
export const readPlanApi = (id: string) => call<PlanWire>(`${BASE}/${encodeURIComponent(id)}`, { method: 'GET' });
export const savePlanApi = (id: string, revision: number, doc: PlanDoc) =>
  call<PlanWire>(`${BASE}/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify({ ...doc, revision }) });
export const deletePlanApi = (id: string) => call<void>(`${BASE}/${encodeURIComponent(id)}`, { method: 'DELETE' });

// Monthly actuals (behind WR_ROI_ACTUALS): the fleet link and recorded months.
const planUrl = (id: string) => `${BASE}/${encodeURIComponent(id)}`;
export const fleetAgentsApi = (id: string, fleetId: string) =>
  call<{ agents: string[] }>(`${planUrl(id)}/link?fleetId=${encodeURIComponent(fleetId)}`, { method: 'GET' });
export const linkFleetApi = (id: string, fleetId: string, agentIds: string[]) =>
  call<{ fleetId: string; agentIds: string[]; linkedAt: string }>(`${planUrl(id)}/link`, { method: 'POST', body: JSON.stringify({ fleetId, agentIds }) });
export interface MonthCostWire { month: string; agentCostMicros: string; costPartial: CostPartial | null }
export const monthCostApi = (id: string, month: string) =>
  call<MonthCostWire>(`${planUrl(id)}/months/${encodeURIComponent(month)}/cost`, { method: 'GET' });
export const saveMonthApi = (id: string, month: string, entry: MonthEntry) =>
  call<MonthWire>(`${planUrl(id)}/months/${encodeURIComponent(month)}`, { method: 'PUT', body: JSON.stringify(entry) });

type Failure = { status: number; code: string; field: string | null };

/** What a failed actuals call says, plainly: `read` for the agent list and a month's cost, `save` for linking and recording. */
export function actualsFailureText(r: Failure, action: 'read' | 'save'): string {
  if (r.code === 'fleet_access') return 'You no longer have access to this fleet, so months can’t be recorded.';
  if (r.code === 'access_unavailable') return 'Couldn’t check your access to this fleet. Try again.';
  if (r.code === 'cost_unavailable') return 'WhiteRoom couldn’t read the agent cost for this month. Try again later.';
  if (r.code === 'out_of_history') return 'This month is older than the history the fleet keeps, so its agent cost can’t be read.';
  if (r.code === 'rate_limited') return 'Too many reads in a minute. Wait a moment, then try again.';
  if (r.code === 'not_linked') return 'This business case isn’t tracking a fleet any more. Reload the page.';
  if (r.code === 'invalid' && r.field?.startsWith('agentIds')) return 'One of these agents isn’t in this fleet any more. Pick again.';
  // A read has nothing to save, and a month has no notes to shorten: only these two differ from failureText.
  if (r.code === 'unauthenticated' && action === 'read') return 'Your session ended. Sign in again.';
  if (r.code === 'too_large') return 'This is too large to save.';
  if (r.code === 'network' || r.code === 'not_found' || r.code === 'invalid' || r.code === 'unauthenticated') return failureText(r);
  return action === 'read' ? 'Couldn’t read this from WhiteRoom. Try again.' : 'Could not save. Try again.';
}

/** Plain names for the fields a server check can refuse, by the last part of its path. */
const FIELD_LABELS: Record<string, string> = {
  ...Object.fromEntries(Object.entries(FIELD_SPECS).map(([k, v]) => [k, v.label.toLowerCase()])),
  title: 'the title',
  notes: 'the notes',
  scenarios: 'the scenarios',
  monthlyLaborReductionCents: 'spending that falls a month',
  acceptanceBeforeBps: 'accepted before AI',
  acceptanceAfterBps: 'accepted with AI',
  cases: 'cases handled',
  accepted: 'cases accepted',
  humanSeconds: 'human hours',
  otherCostCents: 'other running costs',
  spendReductionCents: 'actual spending reduction',
  fleetId: 'the fleet',
};

/** "scenarios[0].estimate.monthlyCases" -> "cases per month"; null for a path with no plain name. */
export function fieldLabel(field: string | null): string | null {
  const last = field?.split('.').pop()?.replace(/\[\d+\]$/, '');
  return last && Object.hasOwn(FIELD_LABELS, last) ? FIELD_LABELS[last] : null;
}

/** What a failed call says, plainly. */
export function failureText(r: Failure): string {
  if (r.code === 'network') return 'Could not reach WhiteRoom. Check your connection and try again.';
  if (r.code === 'plan_limit') return `You have ${MAX_PLANS_PER_USER} business cases, the most you can keep. Delete one to save another.`;
  if (r.code === 'unauthenticated') return 'Your session ended. Sign in again, then save.';
  if (r.code === 'not_found') return 'This business case is no longer there. It may have been deleted in another tab.';
  if (r.code === 'invalid') {
    const label = fieldLabel(r.field);
    return label ? `Check ${label} and try again.` : 'Some numbers could not be read. Check them and try again.';
  }
  if (r.code === 'too_large') return 'This business case is too large to save. Shorten the notes.';
  return 'Could not save. Try again.';
}

/** The file a Download makes: the plan's inputs, roi-plan-v1, with no ids or dates. */
export function planFile(doc: PlanDoc): Blob {
  return new Blob([JSON.stringify(doc, null, 2) + '\n'], { type: 'application/json' });
}

export function planFileName(title: string): string {
  const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
  return `${slug || 'business-case'}.json`;
}
