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
import { BAD_AGENT_ID, checkEntry, isRegisterAgentId, type RegisterEntry, type RegisterSummaryRow, type RiskInputsRow } from '@/lib/agent-register';
import { fleetRegisterSummary, fleetRiskInputs, readRegister, writeRegister } from '@/lib/agent-register-store';
import { RISK_ROWS_PER_PAGE } from '@/lib/suggested-risk';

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

/**
 * Why an owner-only register read gave nothing, kept apart:
 * - `reviewer`: a reviewer of the fleet. They get no register data here.
 * - `hidden`: signed out, another fleet, or neither its owner nor a reviewer.
 * - `plan`: the fleet owner's plan is below Individual.
 * - `error`: the read failed, or the request wasn't one this takes.
 */
export type OwnerReadRefusal = { ok: false; kind: 'reviewer' | 'hidden' | 'plan' | 'error'; error: string };

/** `fleetId` is the fleet the rows are for, so a page can drop a reply for a fleet it has left. */
export type RegisterSummaryView = { ok: true; fleetId: string; rows: RegisterSummaryRow[] } | OwnerReadRefusal;
export type RiskInputsView = { ok: true; fleetId: string; inputs: RiskInputsRow[] } | OwnerReadRefusal;

const OWNER_ONLY_SUMMARY = 'The register summary is for the fleet’s owner.';
const OWNER_ONLY_DATA_RISK = 'Data and Risk is for the fleet’s owner. You can see an agent’s footprint in its review.';

/** The owner of this fleet on a plan with the register, or why not. The same checks as loadAgentRegister; a reviewer is told apart, and gets nothing. */
async function ownerOnly(fleetId: unknown, reviewerLine: string): Promise<OwnerReadRefusal | null> {
  if (typeof fleetId !== 'string' || !fleetId) return { ok: false, kind: 'hidden', error: COULD_NOT_LOAD };
  const a = await accessTo(fleetId, true);
  if ('kind' in a) return { ok: false, ...a };
  if (a.role !== 'owner') return { ok: false, kind: 'reviewer', error: reviewerLine };
  const gate = await planError(a.ownerId, false);
  return gate ? { ok: false, ...gate } : null;
}

/**
 * Whether the signed-in user may open Data and Risk for this fleet: its
 * owner, on a plan that includes it (Rev 8, section 8.4). The page asks this
 * before it reads anything, so a reviewer, a teammate holding the fleet's
 * token and a Free fleet each get their own line and no agent list.
 */
export async function checkDataRiskAccess(fleetId: string): Promise<{ ok: true; fleetId: string } | OwnerReadRefusal> {
  return (await ownerOnly(fleetId, OWNER_ONLY_DATA_RISK)) ?? { ok: true, fleetId };
}

/**
 * The fleet register summary (sidebar and Readiness spec Rev 8, section 4.4):
 * per agent, its risk rating, whether the engine has recorded the entry, and
 * when it was last saved. Owner only, behind the plan gate. Includes entries
 * saved but not recorded yet. No other register field; nothing to reviewers.
 */
export async function loadFleetRegisterSummary(fleetId: string): Promise<RegisterSummaryView> {
  const refused = await ownerOnly(fleetId, OWNER_ONLY_SUMMARY);
  if (refused) return refused;
  try {
    return { ok: true, fleetId, rows: await fleetRegisterSummary(fleetId) };
  } catch {
    return { ok: false, kind: 'error', error: COULD_NOT_LOAD };
  }
}

/**
 * The risk inputs for one page of Data and Risk (Rev 8, section 8.5, read 2):
 * per agent with an entry, role in decisions, the two impact answers and the
 * tools labelled with medical or personal financial data. Owner only, behind
 * the plan gate, for at most one page of agents a call. An agent with no
 * entry has no row.
 */
export async function loadRiskInputs(fleetId: string, agentIds: string[]): Promise<RiskInputsView> {
  if (!Array.isArray(agentIds) || agentIds.length > RISK_ROWS_PER_PAGE || !agentIds.every((id) => typeof id === 'string')) {
    return { ok: false, kind: 'error', error: COULD_NOT_LOAD };
  }
  const refused = await ownerOnly(fleetId, OWNER_ONLY_DATA_RISK);
  if (refused) return refused;
  // An id the register can't hold has no entry: left out, never sent to the database.
  const ids = [...new Set(agentIds)].filter(isRegisterAgentId);
  try {
    return { ok: true, fleetId, inputs: await fleetRiskInputs(fleetId, ids) };
  } catch {
    return { ok: false, kind: 'error', error: COULD_NOT_LOAD };
  }
}
