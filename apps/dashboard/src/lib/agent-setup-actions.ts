'use server';

// Agent page › Hosting and platform (org console P4, spec Rev 2 section 5.3). The
// fleet's owner reads and saves; nobody else gets the form. Checked on the
// server on every call with the same owner check as the register's save
// (controlAccessError on the signed-in user's fleet token). Nothing about who
// may save is taken from the browser.

import { auth } from '@/auth';
import { controlAccessError } from '@/lib/control-auth';
import { getFleetAuthCookie } from '@/lib/fleet-session';
import { BAD_SETUP_AGENT_ID, checkSetup, isSetupAgentId, type AgentSetup } from '@/lib/agent-setup';
import { readSetup, writeSetup } from '@/lib/agent-setup-store';

/**
 * - `ok`: the saved answer (null: none yet).
 * - `hidden`: not the fleet's owner, signed out, or a bad id. The form doesn't show.
 * - `error`: the read failed; the form says so.
 */
export type SetupView =
  | { ok: true; setup: AgentSetup | null; updatedAt: string | null }
  | { ok: false; kind: 'hidden' | 'error'; error: string };

export type SetupSave = { ok: true; setup: AgentSetup | null; updatedAt: string | null } | { ok: false; error: string };

const COULD_NOT_LOAD = 'Couldn’t load hosting and platform. Try again.';
const COULD_NOT_SAVE = 'Couldn’t save. Try again.';

/** The signed-in user's id when they own this fleet, or why not. */
async function ownerOf(fleetId: string): Promise<{ userId: string } | { kind: 'hidden' | 'error'; error: string }> {
  const session = await auth().catch(() => null);
  const userId = session?.user?.id;
  if (!userId) return { kind: 'hidden', error: 'Sign in with your WhiteRoom account to change this.' };
  const token = await getFleetAuthCookie(session);
  if (!token) return { kind: 'hidden', error: 'Open this fleet again to change this.' };
  const denied = await controlAccessError(fleetId, token, session);
  if (!denied) return { userId };
  return { kind: denied.status === 503 ? 'error' : 'hidden', error: denied.error };
}

export async function loadAgentSetup(fleetId: string, agentId: string): Promise<SetupView> {
  if (typeof fleetId !== 'string' || !fleetId || !isSetupAgentId(agentId)) return { ok: false, kind: 'hidden', error: BAD_SETUP_AGENT_ID };
  const o = await ownerOf(fleetId);
  if ('kind' in o) return { ok: false, ...o };
  try {
    const s = await readSetup(fleetId, agentId);
    return { ok: true, setup: s && { runsOn: s.runsOn, platform: s.platform, note: s.note }, updatedAt: s?.updatedAt ?? null };
  } catch {
    return { ok: false, kind: 'error', error: COULD_NOT_LOAD };
  }
}

/** Saves where the agent runs. Owner only: an admin or member of the owner's org is refused here, not only in the page. */
export async function saveAgentSetup(fleetId: string, agentId: string, input: unknown): Promise<SetupSave> {
  if (typeof fleetId !== 'string' || !fleetId || !isSetupAgentId(agentId)) return { ok: false, error: BAD_SETUP_AGENT_ID };
  const checked = checkSetup(input);
  if (!checked.ok) return checked;
  const o = await ownerOf(fleetId);
  if ('kind' in o) return { ok: false, error: o.error };
  try {
    const saved = await writeSetup(fleetId, agentId, checked.setup, o.userId);
    if (!saved) return { ok: false, error: 'This fleet has too many agents with a setup saved.' };
    const empty = !checked.setup.runsOn && !checked.setup.platform;
    return { ok: true, setup: empty ? null : checked.setup, updatedAt: saved.updatedAt };
  } catch {
    return { ok: false, error: COULD_NOT_SAVE };
  }
}
