import 'server-only';

// The plan gate (Individual and above) for Industry checks, reviews and sign-off (D5), checked on
// the server for the fleet's owner: the owner's own plan, and for a reviewer
// the plan of the owner who granted them, never the reviewer's.
//
// Read once per request (React cache, for a server action) and kept for a
// short while per owner, so a page that makes several calls (the review, its
// list, its sign-off) reads the plan once. A plan that couldn't be read is
// never kept.

import { cache } from 'react';
import { resolvePlan } from '@/lib/entitlements';
import { INDUSTRY_PLANS } from '@/lib/industry-plan-words';

/** How long one owner's answer is kept: a change of plan shows within this. */
const KEEP_MS = 30_000;
const MAX_KEPT = 2000;
const kept = new Map<string, { at: number; ok: boolean }>();

async function readPlan(ownerId: string, now: number): Promise<boolean | 'unknown'> {
  const hit = kept.get(ownerId);
  if (hit && now - hit.at < KEEP_MS) return hit.ok;
  try {
    const ok = INDUSTRY_PLANS.includes((await resolvePlan(ownerId)).plan);
    if (kept.size >= MAX_KEPT) kept.delete(kept.keys().next().value!);
    kept.set(ownerId, { at: now, ok });
    return ok;
  } catch {
    return 'unknown';
  }
}

const perRequest = cache((ownerId: string) => readPlan(ownerId, Date.now()));

/** Whether the fleet owner's plan includes Industry checks; 'unknown' when the plan couldn't be read (the caller refuses). */
export function industryPlanAllows(ownerId: string): Promise<boolean | 'unknown'> {
  return perRequest(ownerId);
}

/** Tests: forget every kept answer. */
export function _forgetPlans(): void { kept.clear(); }

/**
 * The BFF actions gated on the plan: the reviews' reads, link and sign-off, pack_status, the footprint the review shows,
 * noting the agent register, the exam export (P4-1), Audit trail's compliance events, where an agent operates, and a framework's evidence. review_create stays free (Start a review).
 */
export const PLAN_GATED_ACTIONS: ReadonlySet<string> = new Set(['reviews_list', 'review_get', 'review_link', 'review_signoff', 'pack_status', 'agent_footprint', 'agent_footprints', 'agent_register_noted', 'pack_export', 'compliance_events', 'agent_jurisdictions_get', 'agent_jurisdictions_set', 'evidence_get', 'evidence_scope_save', 'evidence_control_save', 'evidence_review', 'evidence_export']);
