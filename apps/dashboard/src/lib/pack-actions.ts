'use server';

// Industry checks (build spec Rev 9): pack_status, from the dashboard's
// server. Only the fleet's owner gets it. Contacts live in the dashboard's
// database: every agent has one, the owner by default. The server reads the
// fleet's stored contacts in one query and sends the agents whose contact is
// no longer eligible (ineligible_contacts); the engine judges the contact row.
// Nothing about contacts or ownership is taken from the browser.
//
// A fleet's reviewer (Rev 10, N7) gets pack_status too, read-only, for a fleet
// they review now (lib/fleet-reviewers.ts): with the owner's stored token and
// contacts, and the reviewer named as the user.

import { auth } from '@/auth';
import { CONTROL_SECRET_HEADER, CONTROL_USER_HEADER, controlAccessError } from '@/lib/control-auth';
import { getFleetAuthCookie } from '@/lib/fleet-session';
import { NO_REVIEWER_SECRET, OWNER_MUST_REOPEN, REVIEWER_ROLE, reviewerAccess, reviewerSecretSet, ROLE_HEADER } from '@/lib/fleet-reviewers';
import { holdsFleet } from '@/lib/control-actions';
import { AGENT_ID, fleetContacts } from '@/lib/agent-contacts';
import { fleetAreas } from '@/lib/agent-register-store';
import type { Area } from '@/lib/agent-register';
import { MAX_SENT_CONTACTS, UNAVAILABLE } from '@/lib/packs';
import { industryPlanAllows } from '@/lib/industry-plan';
import { INDUSTRY_PLAN_LINE, INDUSTRY_PLAN_LINE_REVIEWER } from '@/lib/industry-plan-words';
import { isUnknownAction, packStatus, WhiteRoomApiError } from '@/lib/whiteroom/client';
import type { PackStatusResult } from '@/lib/whiteroom/types';

/**
 * - `ok`: the engine's reply, with each stored contact's name for the agent table (an agent with none has the owner).
 * - `hidden`: not this fleet's owner, an engine without packs, or the pack is off. The view hides.
 * - `not_found`: no such agent on this fleet (the review says "Agent not found").
 * - `unavailable`: a pack id the engine doesn't ship (from an edited link, say). Asking again can't help, so no Try again.
 * - `error`: anything else. The view says it couldn't load, with a retry.
 * - `plan`: the fleet owner's plan is below Individual (D5): one line and the plan link.
 */
export type PackStatusView =
  | {
    ok: true; status: PackStatusResult; contacts: Record<string, { label: string; eligible: boolean }>; contactsPartial: boolean; contactsUnread: boolean;
    /** Read as the fleet's reviewer, not its owner: the view offers no changes. */
    reviewer?: boolean;
    /**
     * Only with `includeAreas` (the Compliance page): each listed agent's
     * register area, for the rules that relate to its work. An agent with no
     * area is left out. `{}` with `areasUnread` when the read failed.
     */
    areas?: Record<string, Area>;
    areasUnread?: boolean;
  }
  | {
    ok: false; kind: 'hidden' | 'not_found' | 'unavailable' | 'error' | 'plan'; error: string;
    /** With `hidden`: the engine said, by its reason code, that the checks are off for this fleet or this pack. Not set for any other reason to hide. */
    off?: true;
    /** With `unavailable`: the engine said (pack_not_offered) that this deployment doesn't offer the pack at all. */
    notOffered?: true;
  };

const PACK_ID = /^[a-z0-9_-]{1,40}$/;
const COULD_NOT_LOAD = 'Couldn’t load the compliance checks. Try again.';
/** A fleet the viewer holds, opened from an address while another of their fleets is signed in. */
const OWN_FLEET = 'This is one of your own fleets, not one you review. Sign in to it to see its compliance checks here.';

/**
 * Every evaluated agent's rows (or one agent's, with `agentId`), for the fleet's owner or one of its reviewers.
 * `includeSignoff`: also each agent's sign-off summary, for a view that shows a status (same access as the rows).
 * `includeAreas`: also each listed agent's register area (spec compliance-per-agent-regulations §4.2), for the
 * Compliance page only: never with `agentId`, and Overview and Data and Risk don't ask for it.
 */
export async function loadPackStatus(fleetId: string, packId: string, agentId?: string, includeSignoff = false, includeAreas = false): Promise<PackStatusView> {
  if (typeof fleetId !== 'string' || !fleetId) return { ok: false, kind: 'error', error: COULD_NOT_LOAD };
  if (typeof packId !== 'string' || !PACK_ID.test(packId)) return { ok: false, kind: 'unavailable', error: UNAVAILABLE };
  if (agentId !== undefined && (typeof agentId !== 'string' || !AGENT_ID.test(agentId))) return { ok: false, kind: 'not_found', error: 'Agent not found.' };

  const session = await auth().catch(() => null);
  const userId = session?.user?.id;
  if (!userId) return { ok: false, kind: 'hidden', error: 'Sign in with your WhiteRoom account to see compliance checks.' };
  let token = await getFleetAuthCookie(session);
  // The owner of this fleet, checked on the server: a teammate, an unlinked fleet or another fleet's token is refused.
  let denied = token ? await controlAccessError(fleetId, token, session) : { status: 403 as const, error: 'Open this fleet again to see compliance checks.' };
  // Else a reviewer of this fleet, checked now: their calls go with the owner's stored token, and the owner's contacts.
  let ownerId = userId;
  let reviewer = false;
  if (denied?.status === 403 && !reviewerSecretSet()) {
    // No service secret: the engine couldn't tell a reviewer from the owner, so the owner's token is never used for anyone else.
    denied = NO_REVIEWER_SECRET;
  } else if (denied?.status === 403) {
    const access = await reviewerAccess(fleetId, userId);
    if ('token' in access) {
      ({ token, ownerId } = access);
      reviewer = true;
      denied = null;
    } else if (access.ownerMustReopen) {
      // Only the owner can fix it: said plainly, with no Try again.
      return { ok: false, kind: 'hidden', error: access.error };
    } else if (access.status === 503) {
      denied = access;
    } else if (await holdsFleet(userId, fleetId).catch(() => false)) {
      // One of the viewer's own fleets, opened from an address while another fleet is signed in (a stale link, say).
      return { ok: false, kind: 'hidden', error: OWN_FLEET };
    }
  }
  if (denied || !token) return { ok: false, kind: denied?.status === 503 ? 'error' : 'hidden', error: denied?.error ?? COULD_NOT_LOAD };

  // Industry checks are on Individual and above (D5): the fleet owner's plan, for a reviewer too.
  const plan = await industryPlanAllows(ownerId);
  if (plan === 'unknown') return { ok: false, kind: 'error', error: COULD_NOT_LOAD };
  if (!plan) return { ok: false, kind: 'plan', error: reviewer ? INDUSTRY_PLAN_LINE_REVIEWER : INDUSTRY_PLAN_LINE };

  // A failed contacts read costs only the contact row: none are sent, so the engine reports that row as not
  // checked, and the rest of the view still shows. (On staging a missing migration once failed the whole view.)
  let contacts: Array<{ agentId: string; label: string; eligible: boolean }> = [];
  let contactsUnread = false;
  try {
    contacts = await fleetContacts(fleetId, ownerId);
  } catch (e) {
    contactsUnread = true;
    console.error('[pack-actions] contacts not read:', e instanceof Error ? e.message : 'unknown error');
  }

  const headers: Record<string, string> = {};
  const secret = process.env.WR_DASHBOARD_SERVICE_SECRET;
  if (secret) {
    headers[CONTROL_SECRET_HEADER] = secret;
    headers[CONTROL_USER_HEADER] = userId;
    // The engine applies its reviewer allowlist and never takes the reviewer for the owner.
    if (reviewer) headers[ROLE_HEADER] = REVIEWER_ROLE;
  }
  try {
    // Past the cap the list is partial: send none, so the engine reports the contact row as not checked rather than passed.
    const partial = contacts.length > MAX_SENT_CONTACTS;
    if (partial) contacts = contacts.slice(0, MAX_SENT_CONTACTS);
    const ineligibleContacts = partial || contactsUnread ? undefined : contacts.filter((c) => !c.eligible).map((c) => c.agentId);
    const status = await packStatus(fleetId, packId, { agentId, ineligibleContacts, ...(includeSignoff === true && { includeSignoff: true }) }, token, { headers });
    // A reply for another fleet is never shown.
    if (status.fleetId !== fleetId) return { ok: false, kind: 'error', error: COULD_NOT_LOAD };
    // The areas (D3): only agentId and area, only for the agents in this reply, for the owner or a reviewer past the checks above.
    // A failed read costs only the per-agent rules lines; the rest of the view still shows.
    let areas: Record<string, Area> | undefined;
    let areasUnread = false;
    if (includeAreas === true && agentId === undefined) {
      try {
        areas = await fleetAreas(fleetId, status.agents.items.map((a) => a.agentId));
      } catch (e) {
        areas = {};
        areasUnread = true;
        console.error('[pack-actions] areas not read:', e instanceof Error ? e.message : 'unknown error');
      }
    }
    return {
      ok: true, status, contacts: Object.fromEntries(contacts.map((c) => [c.agentId, { label: c.label, eligible: c.eligible }])), contactsPartial: partial, contactsUnread,
      ...(reviewer && { reviewer: true }),
      ...(areas && { areas }), ...(areasUnread && { areasUnread: true }),
    };
  } catch (e) {
    // The engine rejected the owner's stored token: the owner's to fix, never the reviewer's sign-in.
    if (reviewer && e instanceof WhiteRoomApiError && e.status === 401) return { ok: false, kind: 'hidden', error: OWNER_MUST_REOPEN };
    if (isUnknownAction(e)) return { ok: false, kind: 'hidden', error: 'This WhiteRoom version has no compliance checks yet.' };
    // Any other 400 is a request the engine won't take (a pack id it doesn't ship, or one this region doesn't offer): a retry can't fix it.
    // No reason code: the engine doesn't ship the pack at all (one the synced catalog lists before this engine has it), which reads as not offered too.
    if (e instanceof WhiteRoomApiError && e.status === 400) return { ok: false, kind: 'unavailable', error: UNAVAILABLE, ...((e.code === 'pack_not_offered' || !e.code) && { notOffered: true as const }) };
    // Branch on the engine's reason code only, never its words.
    const code = e instanceof WhiteRoomApiError ? e.code : undefined;
    if (code === 'agent_not_found') return { ok: false, kind: 'not_found', error: 'Agent not found.' };
    // Off for this fleet, a fleet that isn't saved, or this pack turned off: nothing to show.
    if (code === 'not_available' || code === 'no_fleet' || code === 'pack_off') {
      return { ok: false, kind: 'hidden', error: 'Compliance checks aren’t on for this fleet.', off: true };
    }
    return { ok: false, kind: 'error', error: COULD_NOT_LOAD };
  }
}
