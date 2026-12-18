import 'server-only';

// Reviews (industry checks build spec Rev 10): review_get and review_signoff
// judge the contact row on the dashboard's data, as pack_status does. The BFF
// adds the agents whose stored contact no longer counts (ineligible_contacts),
// read here from the fleet owner's contacts in one query. Whatever the browser
// sent in that field is dropped: contacts are never taken from it.

import { fleetContacts } from '@/lib/agent-contacts';
import { MAX_SENT_CONTACTS } from '@/lib/packs';

/** The actions whose rows include the contact row: a review's, and a framework's evidence (its agent_contact fact). */
export const REVIEW_CONTACT_ACTIONS: ReadonlySet<string> = new Set(['review_get', 'review_signoff', 'evidence_get', 'evidence_review', 'evidence_export']);

/**
 * The body with the server's ineligible_contacts for `fleetId` (its owner's
 * stored contacts). Past the cap, or when the read fails, none are sent, so
 * the engine reports the contact row as not checked rather than passed.
 * Other actions, and a body that isn't a JSON object, pass unchanged.
 */
export async function withReviewContacts(body: string, fleetId: string, ownerId: string, read: typeof fleetContacts = fleetContacts): Promise<string> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return body;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return body;
  const sent = parsed as Record<string, unknown>;
  if (typeof sent.action !== 'string' || !REVIEW_CONTACT_ACTIONS.has(sent.action)) return body;
  const { ineligible_contacts: _dropped, ...out } = sent;
  void _dropped;
  try {
    const contacts = await read(fleetId, ownerId);
    if (contacts.length <= MAX_SENT_CONTACTS) out.ineligible_contacts = contacts.filter((c) => !c.eligible).map((c) => c.agentId);
  } catch (e) {
    console.error('[review-contacts] contacts not read:', e instanceof Error ? e.message : 'unknown error');
  }
  return JSON.stringify(out);
}
