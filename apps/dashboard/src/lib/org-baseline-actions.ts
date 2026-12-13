'use server';

// The org baseline's callable surface on /organization (spec §5.2): save
// rules, leave fleets out, retry a fleet. Owners and admins only (decision
// O2), of their own organization: none of these take an organization id.
// The role is checked here, fresh each time, and again under the
// organization's lock inside each write (organizations.ts mutate()).
//
// Kept apart from lib/organization-actions.ts, which the sidebar imports: a
// 'use server' module's exports are named in the bundle of whatever imports it.

import { NotAdminError } from '@/lib/admin';
import { coveredFleetIds, orgMayRetry, saveOrgRules, setOrgExclusions } from '@/lib/org-baseline';
import { orgBaselineOn, syncOrgFleet, syncOrgFleets, type FanOutSummary, type OrgRule } from '@/lib/org-baseline-sync';
import { canManage, currentActor, getActiveMembership, OrgAccessError, OrgError, type MutationContext } from '@/lib/organizations';

export type BaselineResult<T = object> = ({ ok: true } & T) | { ok: false; error: string };

const NOT_ON = 'Org rules aren’t available yet.';

function refused(err: unknown): { ok: false; error: string } {
  if (err instanceof NotAdminError || err instanceof OrgAccessError) return { ok: false, error: 'Not allowed.' };
  if (err instanceof OrgError) return { ok: false, error: err.message };
  console.error('[org-baseline] action failed');
  return { ok: false, error: 'Something went wrong. Please try again.' };
}

/** The caller's own org, when they're an owner or admin of it. Read fresh. */
async function managed(): Promise<MutationContext> {
  if (!orgBaselineOn()) throw new OrgError(NOT_ON);
  const actor = await currentActor();
  const membership = await getActiveMembership(actor.id);
  if (!membership || !canManage(membership.role)) throw new OrgAccessError();
  return { actor, orgId: membership.orgId, as: 'org' };
}

/**
 * Saves org rules (each with the version the admin saw), then puts them on
 * every covered fleet, 10 at a time. The save stands even if some fleets
 * couldn't take them: each fleet's result is in org_rule_status.
 */
export async function saveOrgBaseline(rules: unknown): Promise<BaselineResult<{ rules: OrgRule[]; sync: FanOutSummary }>> {
  try {
    const ctx = await managed();
    const saved = await saveOrgRules(ctx, rules);
    const sync = await syncOrgFleets(ctx.orgId, await coveredFleetIds(ctx.orgId));
    return { ok: true, rules: saved, sync };
  } catch (err) {
    return refused(err);
  }
}

/** Sets the fleets left out, as a whole list; the fleets that changed are synced. */
export async function setOrgBaselineExclusions(fleetIds: unknown): Promise<BaselineResult<{ sync: FanOutSummary }>> {
  try {
    const ctx = await managed();
    const changed = await setOrgExclusions(ctx, fleetIds);
    return { ok: true, sync: await syncOrgFleets(ctx.orgId, changed) };
  } catch (err) {
    return refused(err);
  }
}

/** Retry: syncs one fleet the console shows, or one that left and still has a line here. */
export async function retryOrgBaselineFleet(fleetId: unknown): Promise<BaselineResult<{ outcome: string; error: string | null }>> {
  try {
    const ctx = await managed();
    if (typeof fleetId !== 'string' || !(await orgMayRetry(ctx.orgId, fleetId))) throw new OrgError('That fleet isn’t in this organization.');
    const r = await syncOrgFleet(ctx.orgId, fleetId);
    return { ok: true, outcome: r.outcome, error: r.error ?? null };
  } catch (err) {
    return refused(err);
  }
}
