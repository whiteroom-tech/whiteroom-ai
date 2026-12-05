'use server';

// Agent page › Register (industry checks Phase 4). The fleet's owner reads
// and saves; a reviewer of the fleet reads only. Checked on the server on
// every call: the owner by controlAccessError, a reviewer by reviewerAccess,
// and the fleet owner's plan (Individual and above, as Industry checks).
// Nothing about who may save is taken from the browser.
//
// Saving writes the dashboard's row only. The browser then asks the BFF to
// note it (agent_register_noted), and the BFF sends the stored hash, never one
// from the browser.

import { auth } from '@/auth';
import { controlAccessError } from '@/lib/control-auth';
import { getFleetAuthCookie } from '@/lib/fleet-session';
import { reviewerAccess } from '@/lib/fleet-reviewers';
import { industryPlanAllows } from '@/lib/industry-plan';
import { INDUSTRY_PLAN_LINE, INDUSTRY_PLAN_LINE_REVIEWER } from '@/lib/industry-plan-words';
import { BAD_AGENT_ID, checkEntry, isRegisterAgentId, type RegisterEntry } from '@/lib/agent-register';
import { readRegister, writeRegister } from '@/lib/agent-register-store';

/**
 * - `ok`: the entry (null: none saved yet), whether its hash is in the audit trail, and the viewer's role.
 * - `hidden`: not the owner or a reviewer, signed out, or a bad id. The panel doesn't show.
 * - `plan`: the fleet owner's plan is below Individual.
 * - `error`: the read failed; the panel says so.
 */
export type RegisterView =
  | { ok: true; role: 'owner' | 'reviewer'; entry: RegisterEntry | null; noted: boolean; updatedAt: string | null }
  | { ok: false; kind: 'hidden' | 'plan' | 'error'; error: string };

/** A save is never noted yet: only the engine's confirmed reply to agent_register_noted marks it. */
export type RegisterSave = { ok: true; entry: RegisterEntry; updatedAt: string } | { ok: false; error: string };

const COULD_NOT_LOAD = 'Couldn’t load the register. Try again.';
const COULD_NOT_SAVE = 'Couldn’t save. Try again.';

type Access = { role: 'owner' | 'reviewer'; userId: string; ownerId: string } | { kind: 'hidden' | 'error'; error: string };

/** Who the signed-in user is to this fleet: its owner, a reviewer of it now, or neither. */
async function accessTo(fleetId: string, allowReviewer: boolean): Promise<Access> {
  const session = await auth().catch(() => null);
  const userId = session?.user?.id;
  if (!userId) return { kind: 'hidden', error: 'Sign in with your WhiteRoom account to see the register.' };
  const token = await getFleetAuthCookie(session);
  const denied = token ? await controlAccessError(fleetId, token, session) : { status: 403 as const, error: 'Open this fleet again to see the register.' };
  if (!denied) return { role: 'owner', userId, ownerId: userId };
  if (denied.status !== 403 || !allowReviewer) return { kind: denied.status === 503 ? 'error' : 'hidden', error: denied.error };
  const access = await reviewerAccess(fleetId, userId);
  if ('token' in access) return { role: 'reviewer', userId, ownerId: access.ownerId };
  return { kind: access.status === 503 && !access.ownerMustReopen ? 'error' : 'hidden', error: access.error };
}

async function planError(ownerId: string, reviewer: boolean): Promise<{ kind: 'plan' | 'error'; error: string } | null> {
  const plan = await industryPlanAllows(ownerId);
  if (plan === 'unknown') return { kind: 'error', error: COULD_NOT_LOAD };
  return plan ? null : { kind: 'plan', error: reviewer ? INDUSTRY_PLAN_LINE_REVIEWER : INDUSTRY_PLAN_LINE };
}

/** The agent's register entry, for the fleet's owner or one of its reviewers. */
export async function loadAgentRegister(fleetId: string, agentId: string): Promise<RegisterView> {
  if (typeof fleetId !== 'string' || !fleetId || !isRegisterAgentId(agentId)) return { ok: false, kind: 'hidden', error: BAD_AGENT_ID };
  const a = await accessTo(fleetId, true);
  if ('kind' in a) return { ok: false, ...a };
  const gate = await planError(a.ownerId, a.role === 'reviewer');
  if (gate) return { ok: false, ...gate };
  try {
    const stored = await readRegister(fleetId, agentId);
    return { ok: true, role: a.role, entry: stored?.entry ?? null, noted: stored?.noted ?? false, updatedAt: stored?.updatedAt ?? null };
  } catch {
    return { ok: false, kind: 'error', error: COULD_NOT_LOAD };
  }
}

/** Saves the agent's register entry. Owner only: a reviewer is refused here, not only in the page. */
export async function saveAgentRegister(fleetId: string, agentId: string, input: unknown): Promise<RegisterSave> {
  if (typeof fleetId !== 'string' || !fleetId || !isRegisterAgentId(agentId)) return { ok: false, error: BAD_AGENT_ID };
  const checked = checkEntry(input, agentId);
  if (!checked.ok) return { ok: false, error: checked.error };
  const a = await accessTo(fleetId, false);
  if ('kind' in a) return { ok: false, error: a.error };
  const gate = await planError(a.ownerId, false);
  if (gate) return { ok: false, error: gate.kind === 'plan' ? gate.error : COULD_NOT_SAVE };
  try {
    const saved = await writeRegister(fleetId, checked.entry, a.userId);
    if (!saved) return { ok: false, error: 'This fleet’s register is full.' };
    return { ok: true, entry: checked.entry, updatedAt: saved.updatedAt };
  } catch {
    return { ok: false, error: COULD_NOT_SAVE };
  }
}
