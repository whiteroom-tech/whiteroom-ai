'use server';

// Industry checks (build spec Rev 9): pack_status, from the dashboard's
// server. Only the fleet's owner gets it. Contacts live in the dashboard's
// database: every agent has one, the owner by default. The server reads the
// fleet's stored contacts in one query and sends the agents whose contact is
// no longer eligible (ineligible_contacts); the engine judges the contact row.
// Nothing about contacts or ownership is taken from the browser.

import { auth } from '@/auth';
import { CONTROL_SECRET_HEADER, CONTROL_USER_HEADER, controlAccessError } from '@/lib/control-auth';
import { getFleetAuthCookie } from '@/lib/fleet-session';
import { AGENT_ID, fleetContacts } from '@/lib/agent-contacts';
import { MAX_SENT_CONTACTS, UNAVAILABLE } from '@/lib/packs';
import { isUnknownAction, packStatus, WhiteRoomApiError } from '@/lib/whiteroom/client';
import type { PackStatusResult } from '@/lib/whiteroom/types';

/**
 * - `ok`: the engine's reply, with each stored contact's name for the agent table (an agent with none has the owner).
 * - `hidden`: not this fleet's owner, an engine without packs, or the pack is off. The view hides.
 * - `not_found`: no such agent on this fleet (the review says "Agent not found").
 * - `unavailable`: a pack id the engine doesn't ship (from an edited link, say). Asking again can't help, so no Try again.
 * - `error`: anything else. The view says it couldn't load, with a retry.
 */
export type PackStatusView =
  | { ok: true; status: PackStatusResult; contacts: Record<string, { label: string; eligible: boolean }>; contactsPartial: boolean; contactsUnread: boolean }
  | { ok: false; kind: 'hidden' | 'not_found' | 'unavailable' | 'error'; error: string };

const PACK_ID = /^[a-z0-9_-]{1,40}$/;
const COULD_NOT_LOAD = 'Couldn’t load the industry checks. Try again.';

/** Every evaluated agent's rows (or one agent's, with `agentId`), for the fleet's owner only. */
export async function loadPackStatus(fleetId: string, packId: string, agentId?: string): Promise<PackStatusView> {
  if (typeof fleetId !== 'string' || !fleetId) return { ok: false, kind: 'error', error: COULD_NOT_LOAD };
  if (typeof packId !== 'string' || !PACK_ID.test(packId)) return { ok: false, kind: 'unavailable', error: UNAVAILABLE };
  if (agentId !== undefined && (typeof agentId !== 'string' || !AGENT_ID.test(agentId))) return { ok: false, kind: 'not_found', error: 'Agent not found.' };

  const session = await auth().catch(() => null);
  const userId = session?.user?.id;
  if (!userId) return { ok: false, kind: 'hidden', error: 'Sign in with your WhiteRoom account to see industry checks.' };
  const token = await getFleetAuthCookie(session);
  if (!token) return { ok: false, kind: 'hidden', error: 'Open this fleet again to see industry checks.' };
  // The owner of this fleet, checked on the server: a teammate, an unlinked fleet or another fleet's token is refused.
  const denied = await controlAccessError(fleetId, token, session);
  if (denied) return { ok: false, kind: denied.status === 503 ? 'error' : 'hidden', error: denied.error };

  // A failed contacts read costs only the contact row: none are sent, so the engine reports that row as not
  // checked, and the rest of the view still shows. (On staging a missing migration once failed the whole view.)
  let contacts: Array<{ agentId: string; label: string; eligible: boolean }> = [];
  let contactsUnread = false;
  try {
    contacts = await fleetContacts(fleetId, userId);
  } catch (e) {
    contactsUnread = true;
    console.error('[pack-actions] contacts not read:', e instanceof Error ? e.message : 'unknown error');
  }

  const headers: Record<string, string> = {};
  const secret = process.env.WR_DASHBOARD_SERVICE_SECRET;
  if (secret) {
    headers[CONTROL_SECRET_HEADER] = secret;
    headers[CONTROL_USER_HEADER] = userId;
  }
  try {
    // Past the cap the list is partial: send none, so the engine reports the contact row as not checked rather than passed.
    const partial = contacts.length > MAX_SENT_CONTACTS;
    if (partial) contacts = contacts.slice(0, MAX_SENT_CONTACTS);
    const ineligibleContacts = partial || contactsUnread ? undefined : contacts.filter((c) => !c.eligible).map((c) => c.agentId);
    const status = await packStatus(fleetId, packId, { agentId, ineligibleContacts }, token, { headers });
    // A reply for another fleet is never shown.
    if (status.fleetId !== fleetId) return { ok: false, kind: 'error', error: COULD_NOT_LOAD };
    return { ok: true, status, contacts: Object.fromEntries(contacts.map((c) => [c.agentId, { label: c.label, eligible: c.eligible }])), contactsPartial: partial, contactsUnread };
  } catch (e) {
    if (isUnknownAction(e)) return { ok: false, kind: 'hidden', error: 'This engine has no industry checks yet.' };
    // Any other 400 is a request the engine won't take (a pack id it doesn't ship): a retry can't fix it.
    if (e instanceof WhiteRoomApiError && e.status === 400) return { ok: false, kind: 'unavailable', error: UNAVAILABLE };
    // Branch on the engine's reason code only, never its words.
    const code = e instanceof WhiteRoomApiError ? e.code : undefined;
    if (code === 'agent_not_found') return { ok: false, kind: 'not_found', error: 'Agent not found.' };
    // Off for this fleet, a fleet that isn't saved, or this pack turned off: nothing to show.
    if (code === 'not_available' || code === 'no_fleet' || code === 'pack_off') {
      return { ok: false, kind: 'hidden', error: 'Industry checks aren’t on for this fleet.' };
    }
    return { ok: false, kind: 'error', error: COULD_NOT_LOAD };
  }
}
