import 'server-only';

// The Teams gate for Industry checks, reviews and sign-off (D5), checked on
// the server for the fleet's owner: the owner's own plan, and for a reviewer
// the plan of the owner who granted them, never the reviewer's.

import { resolvePlan } from '@/lib/entitlements';
import { INDUSTRY_PLANS } from '@/lib/industry-plan-words';

/** Whether the fleet owner's plan includes Industry checks; 'unknown' when the plan couldn't be read (the caller refuses). */
export async function industryPlanAllows(ownerId: string): Promise<boolean | 'unknown'> {
  try {
    return INDUSTRY_PLANS.includes((await resolvePlan(ownerId)).plan);
  } catch {
    return 'unknown';
  }
}

/** The BFF actions gated on the plan: the reviews' reads, link and sign-off, and pack_status. review_create stays free (Start a review). */
export const PLAN_GATED_ACTIONS: ReadonlySet<string> = new Set(['reviews_list', 'review_get', 'review_link', 'review_signoff', 'pack_status']);
