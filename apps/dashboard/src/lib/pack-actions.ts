'use server';

// Industry checks (build spec Rev 9): pack_status, from the dashboard's
// server. Only the fleet's owner gets it. Contacts live in the dashboard's
// database, so the server reads the fleet's eligible ones in one query and
// sends their agent ids to the engine, which judges the contact row. Nothing
// about contacts or ownership is taken from the browser.

import { auth } from '@/auth';
import { CONTROL_SECRET_HEADER, CONTROL_USER_HEADER, controlAccessError } from '@/lib/control-auth';
import { getFleetAuthCookie } from '@/lib/fleet-session';
import { AGENT_ID, eligibleContacts } from '@/lib/agent-contacts';
import { isUnknownAction, packStatus, WhiteRoomApiError } from '@/lib/whiteroom/client';
import type { PackStatusResult } from '@/lib/whiteroom/types';

/**
 * - `ok`: the engine's reply, with each eligible contact's name for the agent table.
 * - `hidden`: not this fleet's owner, an engine without packs, or the pack is off. The view hides.
 * - `not_found`: no such agent on this fleet (the review says "Agent not found").
 * - `error`: anything else. The view says it couldn't load, with a retry.
 */
export type PackStatusView =
  | { ok: true; status: PackStatusResult; contacts: Record<string, string> }
  | { ok: false; kind: 'hidden' | 'not_found' | 'error'; error: string };

const PACK_ID = /^[a-z0-9_-]{1,40}$/;
const COULD_NOT_LOAD = 'Couldn’t load the industry checks. Try again.';

/** Every evaluated agent's rows (or one agent's, with `agentId`), for the fleet's owner only. */
export async function loadPackStatus(fleetId: string, packId: string, agentId?: string): Promise<PackStatusView> {
  if (typeof fleetId !== 'string' || !fleetId || typeof packId !== 'string' || !PACK_ID.test(packId)) return { ok: false, kind: 'error', error: COULD_NOT_LOAD };
  if (agentId !== undefined && (typeof agentId !== 'string' || !AGENT_ID.test(agentId))) return { ok: false, kind: 'not_found', error: 'Agent not found.' };

  const session = await auth().catch(() => null);
  const userId = session?.user?.id;
  if (!userId) return { ok: false, kind: 'hidden', error: 'Sign in with your WhiteRoom account to see industry checks.' };
  const token = await getFleetAuthCookie(session);
  if (!token) return { ok: false, kind: 'hidden', error: 'Open this fleet again to see industry checks.' };
  // The owner of this fleet, checked on the server: a teammate, an unlinked fleet or another fleet's token is refused.
  const denied = await controlAccessError(fleetId, token, session);
  if (denied) return { ok: false, kind: denied.status === 503 ? 'error' : 'hidden', error: denied.error };

  let contacts: Array<{ agentId: string; label: string }>;
  try {
    contacts = await eligibleContacts(fleetId, userId);
  } catch {
    return { ok: false, kind: 'error', error: COULD_NOT_LOAD };
  }

  const headers: Record<string, string> = {};
  const secret = process.env.WR_DASHBOARD_SERVICE_SECRET;
  if (secret) {
    headers[CONTROL_SECRET_HEADER] = secret;
    headers[CONTROL_USER_HEADER] = userId;
  }
  try {
    const status = await packStatus(fleetId, packId, { agentId, contacts: contacts.map((c) => c.agentId) }, token, { headers });
    // A reply for another fleet is never shown.
    if (status.fleetId !== fleetId) return { ok: false, kind: 'error', error: COULD_NOT_LOAD };
    return { ok: true, status, contacts: Object.fromEntries(contacts.map((c) => [c.agentId, c.label])) };
  } catch (e) {
    if (isUnknownAction(e)) return { ok: false, kind: 'hidden', error: 'This engine has no industry checks yet.' };
    if (e instanceof WhiteRoomApiError && e.status === 404 && agentId !== undefined && /agent not found/i.test(e.reason ?? '')) return { ok: false, kind: 'not_found', error: 'Agent not found.' };
    // Off for this fleet (404 from the engine's flag), or this pack turned off (409 pack_off): nothing to show.
    if (e instanceof WhiteRoomApiError && (e.status === 404 || (e.status === 409 && /isn.t turned on/i.test(e.reason ?? '')))) {
      return { ok: false, kind: 'hidden', error: 'Industry checks aren’t on for this fleet.' };
    }
    return { ok: false, kind: 'error', error: COULD_NOT_LOAD };
  }
}
