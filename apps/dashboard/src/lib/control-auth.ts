import 'server-only';
import type { Session } from 'next-auth';
import { auth } from '@/auth';
import { type CredColumn, readCred } from '@/lib/cred-seal';
import { db } from '@/lib/db';
import { ownerActionOf } from '@/lib/owner-actions';
import { isAuthError, tokenLogin } from '@/lib/whiteroom/client';

// The owner's actions are defined in owner-actions.ts, which the browser also reads.
export { CLOUD_IDENTITY_PROVIDERS, DASHBOARD_ONLY_ACTIONS } from '@/lib/owner-actions';

/**
 * Reads the engine answers in full only with the dashboard's service secret,
 * sent only for the fleet's owner (the same check as control actions):
 * governance_list hides Keywords lists from a bare fleet key, which every
 * agent holds and any account can link, so anyone else gets their counts;
 * export_audit_full (the whole audit history) and export_calls (the signed
 * call log) are the owner's to fetch, and the BFF refuses them to anyone else.
 */
export const SECRET_READ_ACTIONS: ReadonlySet<string> = new Set(['governance_list', 'export_audit_full', 'export_calls']);

/** The reads the BFF refuses to anyone but the fleet's owner, with what it tells them. */
export const OWNER_ONLY_READS: Readonly<Record<string, string>> = {
  export_audit_full: 'Only this fleet’s owner can export its full audit trail.',
  export_calls: 'Only this fleet’s owner can download its signed log.',
};

/** The action and fleet a BFF body reads, when it's one of SECRET_READ_ACTIONS; else null. */
export function secretReadOf(body: string): { action: string; fleetId: string } | null {
  try {
    const { action, fleet_id } = (JSON.parse(body) ?? {}) as { action?: unknown; fleet_id?: unknown };
    return typeof action === 'string' && SECRET_READ_ACTIONS.has(action) && typeof fleet_id === 'string' && fleet_id ? { action, fleetId: fleet_id } : null;
  } catch {
    return null;
  }
}

export const CONTROL_SECRET_HEADER = 'x-wr-dashboard-secret';
/** The signed-in account behind a control action, sent with the secret so the engine records who acted. */
export const CONTROL_USER_HEADER = 'x-wr-dashboard-user';

/** The action and fleet named in a BFF body, or null when it isn't a control action. */
export function controlActionOf(body: string): { action: string; fleetId: string | null } | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object') return null;
  const action = ownerActionOf(parsed);
  if (!action) return null;
  const { fleet_id } = parsed as { fleet_id?: unknown };
  return { action, fleetId: typeof fleet_id === 'string' && fleet_id ? fleet_id : null };
}

export interface ControlDenial {
  status: 403 | 400 | 503;
  error: string;
}

/** A fleet credential stored on the signed-in account, and the fleet it was saved for. */
export interface HeldCredential {
  token: string;
  /** NULL for rows saved before fleet ids were recorded. */
  fleetId: string | null;
}

/**
 * How the forwarded credential relates to the account's stored ones:
 * - `linked`: the account holds it for exactly this fleet.
 * - `unknown-fleet`: the account holds it, but on a row with no fleet id, so
 *   which fleet it grants has to be asked of the engine.
 * - `none`: the account doesn't hold it, or holds it for another fleet.
 */
export function credentialGrant(held: HeldCredential[], fleetId: string, token: string): 'linked' | 'unknown-fleet' | 'none' {
  const same = held.filter((h) => h.token === token);
  if (same.some((h) => h.fleetId === fleetId)) return 'linked';
  return same.some((h) => h.fleetId === null) ? 'unknown-fleet' : 'none';
}

/** An account holding a fleet: its provisioned fleet, or a user_fleets link. */
export interface FleetHolder {
  userId: string;
  /** The fleet is the account's own provisioned fleet (users.fleet_id). */
  provisioned: boolean;
  /**
   * When the account got the fleet, epoch seconds: users.fleet_provisioned_at
   * (users.created_at for rows provisioned before it was recorded) or
   * user_fleets.created_at.
   */
  since: number;
}

/**
 * The fleet's owner: the account that provisioned it, else the one that
 * linked it first. Anyone holding a fleet's token can link it to their own
 * account, an agent included, since the engine hands the token to whoever
 * holds the fleet's provider key. Being first is what an agent linking later
 * can't fake. Ties go to the lower user id so the answer is stable.
 */
export function fleetOwner(holders: FleetHolder[]): string | null {
  const [first] = [...holders].sort((a, b) =>
    Number(b.provisioned) - Number(a.provisioned) || a.since - b.since || a.userId.localeCompare(b.userId));
  return first?.userId ?? null;
}

/**
 * A provisioned holder's `since`: when the account provisioned the fleet, not
 * when the account was made, so an older account provisioning a fleet later
 * can't rank ahead of the accounts that already held it. Rows provisioned
 * before fleet_provisioned_at was recorded fall back to created_at.
 */
const PROVISIONED_SINCE = 'extract(epoch FROM COALESCE(fleet_provisioned_at, created_at))::float8';

type Queryable = Pick<ReturnType<typeof db>, 'query'>;

/**
 * Every account holding the fleet: rows saved for it, plus rows with no fleet
 * id that hold its token. A fleet token belongs to one fleet, so an old row's
 * owner still counts before anyone who linked the fleet later. Tokens are
 * encrypted, so fleet-id-less rows are matched here, not in SQL. Boot gives
 * them their fleet id (recordLegacyFleetIds), so the ones left are only those
 * the engine couldn't resolve: few, and fewer each boot.
 */
export async function fleetHolders(fleetId: string, token: string, q: Queryable = db()): Promise<FleetHolder[]> {
  const { rows } = await q.query(
    `SELECT 'users' AS "table", id AS "userId", true AS provisioned, ${PROVISIONED_SINCE} AS since,
            fleet_id AS "fleetId", fleet_token AS plain, fleet_token_enc AS sealed
       FROM users WHERE fleet_id = $1 OR (fleet_id IS NULL AND (fleet_token IS NOT NULL OR fleet_token_enc IS NOT NULL))
     UNION ALL
     SELECT 'user_fleets', user_id, false, extract(epoch FROM created_at)::float8, fleet_id, fleet_token, fleet_token_enc
       FROM user_fleets WHERE fleet_id = $1 OR fleet_id IS NULL`,
    [fleetId],
  );
  return rows
    .filter((r) => r.fleetId === fleetId
      || readCred(`${r.table}.fleet_token` as CredColumn, r.userId, r.plain, r.sealed) === token)
    .map((r) => ({ userId: r.userId, provisioned: r.provisioned, since: r.since }));
}

/**
 * fleetHolders for several fleets in one read: each fleet's holders, by
 * fleet id or, for rows with none, by that fleet's token. The same rule as
 * fleetHolders; each fleet-id-less row is decrypted once, not once per fleet.
 */
export async function fleetHoldersMany(fleets: Array<{ fleetId: string; token: string }>, q: Queryable = db()): Promise<Map<string, FleetHolder[]>> {
  const out = new Map<string, FleetHolder[]>(fleets.map((f) => [f.fleetId, []]));
  if (fleets.length === 0) return out;
  const { rows } = await q.query(
    `SELECT 'users' AS "table", id AS "userId", true AS provisioned, ${PROVISIONED_SINCE} AS since,
            fleet_id AS "fleetId", fleet_token AS plain, fleet_token_enc AS sealed
       FROM users WHERE fleet_id = ANY($1) OR (fleet_id IS NULL AND (fleet_token IS NOT NULL OR fleet_token_enc IS NOT NULL))
     UNION ALL
     SELECT 'user_fleets', user_id, false, extract(epoch FROM created_at)::float8, fleet_id, fleet_token, fleet_token_enc
       FROM user_fleets WHERE fleet_id = ANY($1) OR fleet_id IS NULL`,
    [[...out.keys()]],
  );
  const byToken = new Map(fleets.map((f) => [f.token, f.fleetId]));
  for (const r of rows) {
    const holder = { userId: r.userId, provisioned: r.provisioned, since: r.since };
    if (r.fleetId) { out.get(r.fleetId)?.push(holder); continue; }
    const token = readCred(`${r.table}.fleet_token` as CredColumn, r.userId, r.plain, r.sealed);
    const fleetId = token ? byToken.get(token) : undefined;
    if (fleetId) out.get(fleetId)!.push(holder);
  }
  return out;
}

/**
 * Serialises, per fleet, the writes that make an account a holder of it
 * (provisioning and linking), so two accounts can't both pass the ownership
 * check at once. Transaction-scoped: call inside BEGIN.
 */
export async function lockFleetHolders(q: Queryable, fleetId: string): Promise<void> {
  await q.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`provision-fleet:${fleetId}`]);
}

/** Each fleet's owner (fleetOwner over every account holding it), in one query; absent when nobody holds it. `q`: a transaction's client, to see its own writes. */
export async function fleetOwners(
  fleetIds: string[],
  q: Queryable = db(),
  /** Leave out this account's provisioned holding: who owns each fleet once it lets that go. */
  opts: { notProvisionedBy?: string } = {},
): Promise<Map<string, string>> {
  if (fleetIds.length === 0) return new Map();
  const { rows } = await q.query(
    `SELECT fleet_id AS "fleetId", id AS "userId", true AS provisioned, ${PROVISIONED_SINCE} AS since
       FROM users WHERE fleet_id = ANY($1)
     UNION ALL
     SELECT fleet_id, user_id, false, extract(epoch FROM created_at)::float8
       FROM user_fleets WHERE fleet_id = ANY($1)`,
    [fleetIds],
  );
  const holders = new Map<string, FleetHolder[]>();
  for (const r of rows as (FleetHolder & { fleetId: string })[]) {
    if (opts.notProvisionedBy && r.provisioned && r.userId === opts.notProvisionedBy) continue;
    holders.set(r.fleetId, [...(holders.get(r.fleetId) ?? []), r]);
  }
  const owners = new Map<string, string>();
  for (const [fleetId, list] of holders) {
    const owner = fleetOwner(list);
    if (owner) owners.set(fleetId, owner);
  }
  return owners;
}

const NOT_OWNER: ControlDenial = {
  status: 403,
  error: 'Only this fleet’s owner can change its controls and settings. Another WhiteRoom account added it first; you can still view it.',
};

const NOT_LINKED: ControlDenial = { status: 403, error: 'Your WhiteRoom account isn’t linked to this fleet, so it can’t change its controls or settings.' };
const LOOKUP_FAILED: ControlDenial = { status: 503, error: 'Couldn’t check your access to this fleet. Try again.' };

/**
 * Who may send a control action through the BFF: a signed-in WhiteRoom user
 * whose account holds the fleet token this session forwards, saved for the
 * fleet the request names (users.fleet_token for their own fleet, or a
 * user_fleets row). A session made by pasting a fleet key isn't enough: an
 * agent holds that key too and could script the same login.
 *
 * For a row saved without a fleet id, the engine's token_login says which
 * fleet the token is for, and it must be the requested one.
 *
 * The account must also be the fleet's owner (fleetOwner): other accounts
 * that linked the same fleet can view it but not change its controls.
 *
 * Only fleet tokens are matched, never users.api_key. A session can't hold
 * anything else: /api/fleet/session validates its cookie with token_login,
 * which knows fleet tokens only, and swaps a rejected one (an API key from an
 * older login, say) for the account's fleet token. Accepting the API key
 * here would only widen what an agent holding it could try.
 *
 * Returns the refusal, or null when the call may go ahead. Any failed lookup
 * refuses, so the check fails closed.
 */
type HeldRow = HeldCredential & { table: 'users' | 'user_fleets'; rowId: string };

/** The account's stored fleet credentials that are this token. */
async function heldCredentials(userId: string, token: string): Promise<HeldRow[]> {
  // Tokens are stored encrypted (cred-seal.ts), so they're compared here, not in SQL.
  const { rows } = await db().query(
    `SELECT 'users' AS "table", id AS "rowId", fleet_token AS plain, fleet_token_enc AS sealed, fleet_id AS "fleetId" FROM users WHERE id = $1
     UNION ALL
     SELECT 'user_fleets', id, fleet_token, fleet_token_enc, fleet_id FROM user_fleets WHERE user_id = $1`,
    [userId],
  );
  return rows.map((r) => ({ ...r, token: readCred(`${r.table}.fleet_token` as CredColumn, userId, r.plain, r.sealed) ?? '' }))
    .filter((h) => h.token === token);
}

/** `session`: the caller's already-read session (the BFF reads it once per request); left out, it's read here. */
export async function controlAccessError(fleetId: string | null, token: string, session?: Session | null): Promise<ControlDenial | null> {
  if (session === undefined) session = await auth();
  const userId = session?.user?.id;
  if (!userId) return { status: 403, error: 'Sign in with your WhiteRoom account to change this fleet’s controls or settings.' };
  if (!fleetId) return { status: 400, error: 'fleet_id is required.' };
  let held: HeldRow[];
  try {
    held = await heldCredentials(userId, token);
  } catch {
    return LOOKUP_FAILED;
  }
  const grant = credentialGrant(held, fleetId, token);
  if (grant === 'none') return NOT_LINKED;
  if (grant === 'unknown-fleet') {
    try {
      const login = await tokenLogin(token);
      if (login.fleetId !== fleetId) return NOT_LINKED;
    } catch (e) {
      return isAuthError(e) ? NOT_LINKED : LOOKUP_FAILED;
    }
    await recordFleetId(held.filter((h) => h.fleetId === null), fleetId);
  }
  try {
    return fleetOwner(await fleetHolders(fleetId, token)) === userId ? null : NOT_OWNER;
  } catch {
    return LOOKUP_FAILED;
  }
}

/**
 * At boot (credentials-at-rest D2): saves the engine-verified fleet id on
 * every row saved without one, so the ownership check finds holders by fleet
 * id alone. A token the engine rejects, or one that can't be decrypted,
 * leaves its row as it is; a failed call is retried on the next boot.
 * Returns how many rows got a fleet id.
 */
export async function recordLegacyFleetIds(): Promise<number> {
  const { rows } = await db().query(
    `SELECT 'users' AS "table", id AS "rowId", id AS "userId", fleet_token AS plain, fleet_token_enc AS sealed
       FROM users WHERE fleet_id IS NULL AND (fleet_token IS NOT NULL OR fleet_token_enc IS NOT NULL)
     UNION ALL
     SELECT 'user_fleets', id, user_id, fleet_token, fleet_token_enc FROM user_fleets WHERE fleet_id IS NULL`,
  );
  let recorded = 0;
  for (const r of rows) {
    const token = readCred(`${r.table}.fleet_token` as CredColumn, r.userId, r.plain, r.sealed);
    if (!token) continue;
    try {
      const login = await tokenLogin(token);
      if (!login.fleetId) continue;
      if (await recordFleetId([r], login.fleetId)) recorded++;
    } catch {
      // Rejected or unreachable: left as is.
    }
  }
  return recorded;
}

/**
 * Saves the engine-verified fleet id on rows that have none (rows whose
 * token the engine just confirmed). Best effort: a row missed now stays
 * fleet-id-less and isn't counted as a holder until a later call or boot
 * records it, so a failure can only refuse, never grant. Returns whether
 * every write went through.
 */
async function recordFleetId(rows: { table: 'users' | 'user_fleets'; rowId: string }[], fleetId: string): Promise<boolean> {
  try {
    for (const r of rows) {
      await db().query(`UPDATE ${r.table} SET fleet_id = $2 WHERE id = $1 AND fleet_id IS NULL`, [r.rowId, fleetId]);
    }
    return true;
  } catch {
    return false;
  }
}
