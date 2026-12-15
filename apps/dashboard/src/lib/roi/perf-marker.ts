import 'server-only';
import { auth } from '@/auth';
import { roiPerfLineOn } from './flag';
import { planHeadline } from './headline';
import type { BusinessCaseMarker } from './marker';
import { MAX_PLANS_PER_USER } from './plan';
import { listPlans } from './store';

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
    // Every plan the person can keep (at most 20), so an older readable one is still found.
    const { plans } = await listPlans(userId, { limit: MAX_PLANS_PER_USER });
    if (plans.length === 0) return { kind: 'none' };
    // Newest first; one whose stored inputs no longer pass the checks has no headline, so it is
    // skipped. If none can be read, no row: never invite someone who has business cases to start one.
    const plan = plans.find((p) => !p.unreadable && p.scenarios.length > 0);
    if (!plan) return null;
    return { kind: 'plan', id: plan.id, title: plan.title, ...planHeadline(plan.scenarios[0]) };
  } catch {
    console.warn('[roi] the Performance business case row could not be read; left out');
    return null;
  }
}
