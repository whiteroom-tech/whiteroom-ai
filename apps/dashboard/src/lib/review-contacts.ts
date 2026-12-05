import 'server-only';

// Reviews (industry checks build spec Rev 10): review_get and review_signoff
// judge the contact row on the dashboard's data, as pack_status does. The BFF
// adds the agents whose stored contact no longer counts (ineligible_contacts),
// read here from the fleet owner's contacts in one query. Whatever the browser
// sent in that field is dropped: contacts are never taken from it.

import { fleetContacts } from '@/lib/agent-contacts';
import { MAX_SENT_CONTACTS } from '@/lib/packs';

/** The review actions whose rows include the contact row. */
export const REVIEW_CONTACT_ACTIONS: ReadonlySet<string> = new Set(['review_get', 'review_signoff']);

/**
 * The owner's contacts are kept for a few seconds per fleet, so a sign-off and
 * the review read the page makes right after it read them once.
 */
const KEEP_MS = 15_000;
const MAX_KEPT = 500;
const kept = new Map<string, { at: number; contacts: Awaited<ReturnType<typeof fleetContacts>> }>();
/** Tests: forget every kept read. */
export function _forgetContacts(): void { kept.clear(); }

async function contactsOf(fleetId: string, ownerId: string, read: typeof fleetContacts, now: number) {
  const k = `${fleetId}\u0000${ownerId}`;
  const hit = kept.get(k);
  if (hit && now - hit.at < KEEP_MS) return hit.contacts;
  const contacts = await read(fleetId, ownerId);
  if (kept.size >= MAX_KEPT) kept.delete(kept.keys().next().value!);
  kept.set(k, { at: now, contacts });
  return contacts;
}

/**
 * The body with the server's ineligible_contacts for `fleetId` (its owner's
 * stored contacts). Past the cap, or when the read fails, none are sent, so
 * the engine reports the contact row as not checked rather than passed.
 * Other actions, and a body that isn't a JSON object, pass unchanged.
 */
export async function withReviewContacts(body: string, fleetId: string, ownerId: string, read: typeof fleetContacts = fleetContacts, now = Date.now()): Promise<string> {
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
    const contacts = await contactsOf(fleetId, ownerId, read, now);
    if (contacts.length <= MAX_SENT_CONTACTS) out.ineligible_contacts = contacts.filter((c) => !c.eligible).map((c) => c.agentId);
  } catch (e) {
    console.error('[review-contacts] contacts not read:', e instanceof Error ? e.message : 'unknown error');
  }
  return JSON.stringify(out);
}
