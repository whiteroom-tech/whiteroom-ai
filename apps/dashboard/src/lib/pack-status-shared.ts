// One compliance status read (pack_status), shared in this tab by Overview,
// Compliance checks and Data and Risk: the read in flight, then its reply for
// a minute, as hooks/usePacks.ts shares the packs list. Kept in memory only,
// under the signed-in user, the fleet, the pack and the role it was asked as.
// Compliance checks always asks the server, as it did before, and its reply
// then serves the other two pages.
// Only a reply with rows is kept: a refusal or a failure is asked again.
// Dropped whole when the user changes or signs out (lib/session-local-state.ts),
// after any engine change made from this tab (lib/whiteroom/client.ts), after
// the register, contact and key saves, and on leaving Settings or Organization,
// whose saves go round the engine client.

import type { PackStatusView } from '@/lib/pack-actions';

/** How long a reply is shared: Overview's own minute (READINESS_SHARED_MS), and the packs list's. */
export const PACK_STATUS_SHARED_MS = 60_000;

export type PackStatusRole = 'owner' | 'reviewer';
/**
 * What a page asks for with the rows: 0 nothing more (Data and Risk), 1 the sign-off summary (Overview),
 * 2 the sign-off summary and each agent's area (Compliance checks). A reply with more serves a page that asks for less.
 */
export type PackStatusDetail = 0 | 1 | 2;

interface Entry { detail: PackStatusDetail; at: number; load: Promise<PackStatusView> }
const shared = new Map<string, Entry>();
/** The signed-in user (app/providers.tsx). Empty: nobody known, so nothing is shared. */
let user = '';

const keyOf = (fleetId: string, packId: string, role: PackStatusRole) => `${user}\u0000${fleetId}\u0000${packId}\u0000${role}`;

/** Drops every shared reply, and any read still out: the next read asks the server. */
export function clearPackStatus(): void { shared.clear(); }

/** The signed-in user's id, or '' for none. A change (sign-out, another account) drops everything. */
export function setPackStatusUser(userId: string): void {
  if (userId === user) return;
  user = userId;
  shared.clear();
}

/**
 * The status for this fleet, pack and role: a shared reply under a minute old that holds at least `detail`,
 * else `read`'s. `fresh`: ask anyway (Refresh, Try again, after a save).
 */
export function sharedPackStatus(
  fleetId: string, packId: string, role: PackStatusRole, detail: PackStatusDetail, read: () => Promise<PackStatusView>, fresh = false,
): Promise<PackStatusView> {
  // On the server the module is shared by every request, so it must never hold a reply.
  if (typeof window === 'undefined' || !user) return read();
  const key = keyOf(fleetId, packId, role);
  const hit = shared.get(key);
  if (!fresh && hit && hit.detail >= detail && Date.now() - hit.at < PACK_STATUS_SHARED_MS) return hit.load;
  const entry: Entry = { detail, at: Date.now(), load: read() };
  shared.set(key, entry);
  const drop = () => { if (shared.get(key) === entry) shared.delete(key); };
  entry.load.then((v) => { if (!v || v.ok !== true) drop(); }, drop);
  return entry.load;
}

/** When the shared reply a page asking for `detail` would get was asked for; 0 with none. */
export function packStatusAt(fleetId: string, packId: string, role: PackStatusRole, detail: PackStatusDetail): number {
  const hit = shared.get(keyOf(fleetId, packId, role));
  return hit && hit.detail >= detail ? hit.at : 0;
}
