'use server';

// The org baseline's callable surface on /organization (spec §5.2): save
// rules, leave fleets out, retry a fleet. Owners and admins only (decision
// O2), of their own organization: none of these take an organization id.
// The role is checked here, fresh each time, and again under the
// organization's lock inside each write (organizations.ts mutate()).
//
// Kept apart from lib/organization-actions.ts, which the sidebar imports: a
// 'use server' module's exports are named in the bundle of whatever imports it.

import { after } from 'next/server';
import { NotAdminError } from '@/lib/admin';
import { coveredFleetIds, orgMayRetry, readOrgRuleStatus, saveOrgRules, setOrgExclusions } from '@/lib/org-baseline';
import { FAN_OUT_DEADLINE_MS, type BaselineStatus } from '@/lib/org-baseline-card-view';
import { markPending, syncOrgFleet, syncOrgFleets } from '@/lib/org-baseline-sync';
import type { OrgRule } from '@/lib/org-rules-model';
import { orgBaselineOn } from '@/lib/org-baseline-flag';
import { canManage, currentActor, getActiveMembership, orgFleets, OrgAccessError, OrgError, type MutationContext } from '@/lib/organizations';

export type BaselineResult<T = object> = ({ ok: true } & T) | { ok: false; error: string };

const NOT_ON = 'Org rules aren’t available yet.';

function refused(err: unknown): { ok: false; error: string } {
  if (err instanceof NotAdminError || err instanceof OrgAccessError) return { ok: false, error: 'Not allowed.' };
  if (err instanceof OrgError) return { ok: false, error: err.message };
  console.error('[org-baseline] action failed:', (err as Error)?.message);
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
 * Marks the fleets pending, then syncs them after the response (Next's
 * after()), 10 at a time with a per-fleet timeout, so a 200-fleet save can't
 * outlast the request. Progress is read from org_rule_status.
 */
async function fanOutLater(orgId: string, fleetIds: string[]): Promise<void> {
  // The save has committed: a failed mark mustn't turn it into an error, and the sync still runs.
  await markPending(orgId, fleetIds).catch((err) => console.error('[org-baseline] mark pending failed:', (err as Error)?.message));
  after(async () => {
    try {
      await syncOrgFleets(orgId, fleetIds, { deadline: Date.now() + FAN_OUT_DEADLINE_MS });
    } catch (err) {
      console.error('[org-baseline] fan-out failed:', (err as Error)?.message);
    }
  });
}

/**
 * Saves org rules (each with the version the admin saw). Every covered fleet
 * is marked pending and gets them after the response. The save stands even if
 * some fleets can't take them: each fleet's result is in org_rule_status.
 */
export async function saveOrgBaseline(rules: unknown): Promise<BaselineResult<{ rules: OrgRule[]; fleets: number }>> {
  try {
    const ctx = await managed();
    const saved = await saveOrgRules(ctx, rules);
    const fleets = await coveredFleetIds(ctx.orgId);
    await fanOutLater(ctx.orgId, fleets);
    return { ok: true, rules: saved, fleets: fleets.length };
  } catch (err) {
    return refused(err);
  }
}

/** Sets the fleets left out, as a whole list; the fleets that changed are synced after the response. */
export async function setOrgBaselineExclusions(fleetIds: unknown): Promise<BaselineResult<{ fleets: number }>> {
  try {
    const ctx = await managed();
    const changed = await setOrgExclusions(ctx, fleetIds);
    await fanOutLater(ctx.orgId, changed);
    return { ok: true, fleets: changed.length };
  } catch (err) {
    return refused(err);
  }
}

/** Retry: syncs one fleet a current member owns (covered or left out), now. */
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

/**
 * The card's progress poll: each fleet's last sync, for the fleets the
 * console shows (fleets current members own). Read-only; no router refresh.
 */
export async function readOrgBaselineStatus(): Promise<BaselineResult<{ statuses: BaselineStatus[]; readAt: string }>> {
  try {
    const ctx = await managed();
    const ids = (await orgFleets(ctx.orgId, true)).map((f) => f.fleet_id);
    return { ok: true, statuses: await readOrgRuleStatus(ctx.orgId, ids), readAt: new Date().toISOString() };
  } catch (err) {
    return refused(err);
  }
}
