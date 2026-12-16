import 'server-only';
import { auth } from '@/auth';
import { lastCompletedMonth, linkedLine } from './actuals';
import { linkedPlans } from './actuals-store';
import { fleetAllowed, managedFleetIds } from './fleet-access';
import { roiActualsOn, roiPerfLineOn } from './flag';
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

/**
 * The business cases that track a fleet (§6), one per fleet id, read once with the page: the
 * row shows the current fleet's instead of the newest plan's headline. Null while the row's
 * flag or WR_ROI_ACTUALS is off, without a session, or if the read fails. The person's own
 * plans only, for fleets they can still read now (§7); lost or uncheckable access leaves that
 * fleet out. Several on one fleet: the most recently saved. Only the line leaves the server.
 */
export async function linkedCaseMarkers(): Promise<Record<string, BusinessCaseMarker> | null> {
  if (!roiPerfLineOn() || !roiActualsOn()) return null;
  try {
    const userId = (await auth())?.user?.id;
    if (!userId) return null;
    const month = lastCompletedMonth();
    // Newest first, so the first plan seen for a fleet is the one shown.
    const byFleet = new Map<string, (Awaited<ReturnType<typeof linkedPlans>>)[number]>();
    for (const p of await linkedPlans(userId, month)) if (p.link.forecast && !byFleet.has(p.link.fleetId)) byFleet.set(p.link.fleetId, p);
    // Each fleet checked once, all at once, without reading any token. The managed fleets are
    // read at most once, and only if some fleet is someone else's.
    let managed: Promise<string[]> | undefined;
    const loadManaged = () => (managed ??= managedFleetIds(userId));
    const allowed = await Promise.all([...byFleet.keys()].map(async (f) => (await fleetAllowed(userId, f, undefined, loadManaged)).kind === 'ok'));
    const out: Record<string, BusinessCaseMarker> = {};
    [...byFleet.values()].forEach((p, i) => {
      if (allowed[i]) out[p.link.fleetId] = { kind: 'linked', id: p.id, title: p.title, ...linkedLine(p.link.forecast!, month, p.month) };
    });
    return out;
  } catch {
    console.warn('[roi] the Performance linked business case rows could not be read; left out');
    return null;
  }
}
