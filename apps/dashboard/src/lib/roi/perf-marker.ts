import 'server-only';
import { auth } from '@/auth';
import { roiPerfLineOn } from './flag';
import { planHeadline } from './headline';
import type { BusinessCaseMarker } from './marker';
import { listPlans } from './store';

/** How many of the newest plans to look through for one that can be read. */
const LOOK_AT = 5;

/**
 * The marker behind Performance → Cost's business case row (MVP §6), read once by the page's
 * server component: null (no row, no gap) while the row's flag or the planner is off, without a
 * session, or if the read fails. Owner-scoped through the store: only the signed-in person's
 * own plans are read. Nothing about a plan is logged.
 */
export async function businessCaseMarker(): Promise<BusinessCaseMarker | null> {
  if (!roiPerfLineOn()) return null;
  try {
    const userId = (await auth())?.user?.id;
    if (!userId) return null;
    const { plans } = await listPlans(userId, { limit: LOOK_AT });
    // Newest first; one whose stored inputs no longer pass the checks has no headline, so it is skipped.
    const plan = plans.find((p) => !p.unreadable && p.scenarios.length > 0);
    if (!plan) return { kind: 'none' };
    return { kind: 'plan', id: plan.id, title: plan.title, ...planHeadline(plan.scenarios[0]) };
  } catch {
    console.warn('[roi] the Performance business case row could not be read; left out');
    return null;
  }
}
