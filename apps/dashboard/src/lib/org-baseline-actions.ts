'use server';

// The org baseline's callable surface on /organization (spec §5.2): save
// rules, leave fleets out, retry a fleet. Owners and admins only (decision
// O2), of their own organization: none of these take an organization id.
// The role is checked here, fresh each time, and again under the
// organization's lock inside each write (organizations.ts mutate()).
// A department's rules (department managers MVP §5.4) are saved by an org
// owner or admin or that department's manager, checked under the lock in
// mutateDepartment(), and only with WR_ORG_DEPARTMENTS on. Its page polls and
// retries through its own actions, limited to that department's fleets and
// refused to a manager whose mark has gone (§5.6).
//
// Kept apart from lib/organization-actions.ts, which the sidebar imports: a
// 'use server' module's exports are named in the bundle of whatever imports it.

import { after } from 'next/server';
import { NotAdminError } from '@/lib/admin';
import { coveredFleetIds, orgMayRetry, readOrgRuleStatus, saveOrgRules, setOrgExclusions } from '@/lib/org-baseline';
import { isSandboxFleetId } from '@/lib/fleet-helpers';
import { FAN_OUT_DEADLINE_MS, type BaselineStatus } from '@/lib/org-baseline-card-view';
import { markPending, syncOrgFleet, syncOrgFleets } from '@/lib/org-baseline-sync';
import { departmentFleetIds, saveDepartmentRules } from '@/lib/org-department-rules';
import { departmentMark } from '@/lib/org-departments';
import { orgDepartmentsOn } from '@/lib/org-departments-flag';
import type { OrgRule } from '@/lib/org-rules-model';
import { orgBaselineOn } from '@/lib/org-baseline-flag';
import {
  canManage, currentActor, departmentFleets, getActiveMembership, NotManagerError, orgFleets, OrgAccessError, OrgError, type MutationContext, type OrgRole,
} from '@/lib/organizations';

/** `denied`: a manager whose mark has gone. Their page stops polling and says so. */
export type BaselineResult<T = object> = ({ ok: true } & T) | { ok: false; error: string; denied?: true };

const NOT_ON = 'Org rules aren’t available yet.';

function refused(err: unknown): { ok: false; error: string; denied?: true } {
  if (err instanceof NotManagerError) return { ok: false, error: err.message, denied: true };
  if (err instanceof NotAdminError || err instanceof OrgAccessError) return { ok: false, error: 'Not allowed.' };
  if (err instanceof OrgError) return { ok: false, error: err.message };
  console.error('[org-baseline] action failed:', (err as Error)?.message);
  return { ok: false, error: 'Something went wrong. Please try again.' };
}

/** The caller's own org, when they're an owner or admin of it. Read fresh. */
async function managed(): Promise<MutationContext> {
  const ctx = await ownOrg();
  if (!canManage(ctx.role)) throw new OrgAccessError();
  return ctx;
}

/** The caller's own org, any role: what they may do in it is checked under its lock. */
async function ownOrg(): Promise<MutationContext & { role: OrgRole }> {
  if (!orgBaselineOn()) throw new OrgError(NOT_ON);
  const actor = await currentActor();
  const membership = await getActiveMembership(actor.id);
  if (!membership) throw new OrgAccessError();
  return { actor, orgId: membership.orgId, as: 'org', role: membership.role };
}

/**
 * Marks the fleets pending, then syncs them after the response (Next's
 * after()), 10 at a time with a per-fleet timeout, so a 200-fleet save can't
 * outlast the request. Progress is read from org_rule_status.
 */
async function fanOutLater(orgId: string, fleetIds: string[], by: string): Promise<void> {
  // The save has committed: a failed mark mustn't turn it into an error, and the sync still runs.
  await markPending(orgId, fleetIds).catch((err) => console.error('[org-baseline] mark pending failed:', (err as Error)?.message));
  after(async () => {
    try {
      // `by`: the person who acted, named in each fleet's history.
      await syncOrgFleets(orgId, fleetIds, { deadline: Date.now() + FAN_OUT_DEADLINE_MS, by });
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
    await fanOutLater(ctx.orgId, fleets, ctx.actor.id);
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
    await fanOutLater(ctx.orgId, changed, ctx.actor.id);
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
    const r = await syncOrgFleet(ctx.orgId, fleetId, { by: ctx.actor.id });
    return { ok: true, outcome: r.outcome, error: r.error ?? null };
  } catch (err) {
    return refused(err);
  }
}

/**
 * Saves a department's rules (each with the version the caller saw; Off as
 * `remove`). Only that department's covered fleets are marked pending and get
 * them after the response.
 */
export async function saveDepartmentBaseline(departmentId: unknown, rules: unknown): Promise<BaselineResult<{ rules: OrgRule[]; fleets: number }>> {
  try {
    if (!orgDepartmentsOn()) throw new OrgAccessError();
    const ctx = await ownOrg();
    const saved = await saveDepartmentRules(ctx, departmentId, rules);
    // The save has committed: a failed fleet read mustn't turn it into an error. The fleets catch up on their next sync.
    const fleets = await departmentFleetIds(ctx.orgId, saved.departmentId).catch((err) => {
      console.error('[org-baseline] department fleets not read:', (err as Error)?.message);
      return [] as string[];
    });
    await fanOutLater(ctx.orgId, fleets, ctx.actor.id);
    return { ok: true, rules: saved.rules, fleets: fleets.length };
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

/**
 * A department's fleets, for its page's poll and Retry (department managers
 * MVP §5.6): an org owner or admin of the caller's own org, or that
 * department's manager, read fresh on every call. Its people's owned fleets,
 * covered or left out, as the org's poll reads the console's.
 */
async function departmentScope(rawId: unknown): Promise<MutationContext & { fleetIds: string[] }> {
  if (!orgDepartmentsOn()) throw new OrgAccessError();
  if (typeof rawId !== 'string' || !rawId || rawId.length > 64) throw new OrgError('Choose a department.');
  const ctx = await ownOrg();
  const mark = await departmentMark(ctx.orgId, rawId, ctx.actor.id);
  if (!mark) throw new OrgError('That department no longer exists. Reload.');
  if (!canManage(ctx.role) && !mark.manages) throw new NotManagerError(mark.name);
  return { ...ctx, fleetIds: await departmentFleets(ctx.orgId, rawId) };
}

/** The Department rules page's progress poll: its fleets' last sync. Read-only. */
export async function readDepartmentBaselineStatus(departmentId: unknown): Promise<BaselineResult<{ statuses: BaselineStatus[]; readAt: string }>> {
  try {
    const { orgId, fleetIds } = await departmentScope(departmentId);
    return { ok: true, statuses: await readOrgRuleStatus(orgId, fleetIds), readAt: new Date().toISOString() };
  } catch (err) {
    return refused(err);
  }
}

/** Retry from the Department rules page: syncs one of the department's fleets, now. Any other fleet is refused. */
export async function retryDepartmentBaselineFleet(departmentId: unknown, fleetId: unknown): Promise<BaselineResult<{ outcome: string; error: string | null }>> {
  try {
    const ctx = await departmentScope(departmentId);
    if (typeof fleetId !== 'string' || isSandboxFleetId(fleetId) || !ctx.fleetIds.includes(fleetId)) throw new OrgError('That fleet isn’t in this department.');
    const r = await syncOrgFleet(ctx.orgId, fleetId, { by: ctx.actor.id });
    return { ok: true, outcome: r.outcome, error: r.error ?? null };
  } catch (err) {
    return refused(err);
  }
}
