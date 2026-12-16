import 'server-only';
import { fleetOwners } from '@/lib/control-auth';
import { readCred, type CredColumn } from '@/lib/cred-seal';
import { db } from '@/lib/db';
import { isSandboxFleetId } from '@/lib/fleet-helpers';
import { orgConsoleOn } from '@/lib/org-console';
import { getManagedOrgFleets } from '@/lib/organizations';

// Which fleets a business case may read (Agent ROI MVP spec Rev 2.0 §7): one the person owns
// now (the same owner rule as Controls, control-auth.ts fleetOwner), or one in the department
// or organization they manage (getManagedOrgFleets, the org console's rule, only while the
// console is on). Checked again on every link, month read, record and Performance marker.
//
// The engine reads go with the fleet owner's stored token, on the server only, as a fleet's
// reviewer's do (fleet-reviewers.ts): a manager holds no token of their own. Nothing in a
// request picks the token. Sandbox fleets are never linked.

export type FleetAccess = { kind: 'ok'; token: string } | { kind: 'denied' } | { kind: 'unavailable' };

export interface LinkableFleet { id: string; label: string }

type Queryable = Pick<ReturnType<typeof db>, 'query'>;

interface CredRow { table: 'users' | 'user_fleets'; userId: string; fleetId: string; label: string | null; plain: string | null; sealed: string | null }

/** The stored, fleet-id-known credentials of these accounts (their own fleet and linked ones). */
async function credentialRows(userIds: string[], q: Queryable, fleetId?: string): Promise<CredRow[]> {
  const { rows } = await q.query<CredRow>(
    `SELECT 'users' AS "table", id AS "userId", fleet_id AS "fleetId", NULL::text AS label, fleet_token AS plain, fleet_token_enc AS sealed
       FROM users WHERE id = ANY($1) AND fleet_id IS NOT NULL ${fleetId ? 'AND fleet_id = $2' : ''}
     UNION ALL
     SELECT 'user_fleets', user_id, fleet_id, label, fleet_token, fleet_token_enc
       FROM user_fleets WHERE user_id = ANY($1) AND fleet_id IS NOT NULL ${fleetId ? 'AND fleet_id = $2' : ''}`,
    fleetId ? [userIds, fleetId] : [userIds],
  );
  return rows.filter((r) => !isSandboxFleetId(r.fleetId));
}

const tokenOf = (r: CredRow) => readCred(`${r.table}.fleet_token` as CredColumn, r.userId, r.plain, r.sealed);

/** The fleets this person manages now (none while the org console is off), Sandbox left out. */
export async function managedFleetIds(userId: string): Promise<string[]> {
  if (!orgConsoleOn()) return [];
  return (await getManagedOrgFleets(userId))?.fleetIds.filter((id) => !isSandboxFleetId(id)) ?? [];
}

/** The fleets this person may link now: their own, then the ones they manage. For the picker. */
export async function linkableFleets(userId: string, q: Queryable = db()): Promise<LinkableFleet[]> {
  const own = await credentialRows([userId], q);
  const owners = await fleetOwners([...new Set(own.map((r) => r.fleetId))], q);
  const out = new Map<string, LinkableFleet>();
  for (const r of own) {
    if (owners.get(r.fleetId) !== userId) continue;
    const prev = out.get(r.fleetId);
    if (!prev || (!prev.label && r.label)) out.set(r.fleetId, { id: r.fleetId, label: r.label?.trim() || r.fleetId });
  }
  for (const id of await managedFleetIds(userId)) if (!out.has(id)) out.set(id, { id, label: id });
  return [...out.values()];
}

/**
 * Whether this person may read `fleetId` now, and its owner, without reading any token. A failed
 * lookup is `unavailable`, never access. The managed fleets are read only for a fleet someone
 * else owns, through `managed` when given (a caller checking several fleets shares one read).
 */
export async function fleetAllowed(
  userId: string, fleetId: string, q: Queryable = db(), managed: () => Promise<readonly string[]> = () => managedFleetIds(userId),
): Promise<{ kind: 'ok'; owner: string } | { kind: 'denied' } | { kind: 'unavailable' }> {
  if (!fleetId || fleetId.length > 256 || isSandboxFleetId(fleetId)) return { kind: 'denied' };
  try {
    const owner = (await fleetOwners([fleetId], q)).get(fleetId);
    if (!owner) return { kind: 'denied' };
    if (owner !== userId && !(await managed()).includes(fleetId)) return { kind: 'denied' };
    return { kind: 'ok', owner };
  } catch {
    return { kind: 'unavailable' };
  }
}

/** Whether the owner's credential for the fleet is still stored. Nothing is decrypted. */
export async function ownerCredentialStored(owner: string, fleetId: string, q: Queryable = db()): Promise<boolean> {
  return (await credentialRows([owner], q, fleetId)).some((r) => !!(r.plain || r.sealed));
}

/**
 * Whether this person may read `fleetId` for a business case now, with the token to read it
 * with. A failed lookup is `unavailable`, never access.
 */
export async function fleetAccess(userId: string, fleetId: string, q: Queryable = db()): Promise<FleetAccess> {
  const allowed = await fleetAllowed(userId, fleetId, q);
  if (allowed.kind !== 'ok') return allowed;
  try {
    // The owner's stored token for the fleet: the person's own, or for a manager the owner's.
    const token = (await credentialRows([allowed.owner], q, fleetId)).map(tokenOf).find(Boolean);
    return token ? { kind: 'ok', token } : { kind: 'unavailable' };
  } catch {
    return { kind: 'unavailable' };
  }
}
