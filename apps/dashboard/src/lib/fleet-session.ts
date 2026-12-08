import 'server-only';
import { cookies } from 'next/headers';
import type { Session } from 'next-auth';
import { auth } from '@/auth';
import { readCred } from '@/lib/cred-seal';
import { db } from '@/lib/db';
import { getUserFleets, type UserFleet } from '@/lib/linked-fleets';
import { isSandboxFleetId } from '@/lib/fleet-helpers';

// Server-side custody of the fleet token. The token used to live in
// localStorage (`wr_fleet_token`), where any XSS could exfiltrate a
// long-lived credential; it now rides in an httpOnly cookie that page
// script can never read. Only server code sets or reads it: the /api/fleet/*
// routes, Fleet key's open, the home fleet and key rotation.

export const FLEET_AUTH_COOKIE = 'wr_fleet_auth';

/**
 * Who the fleet cookie was minted for: the next-auth user id, or ANON for a
 * raw token login with no session.
 *
 * Without it, the cookie outlives the person it belongs to. Sign-out clears it
 * with a request that can be cut off by the navigation that follows, and a
 * 30-day cookie that survives lands on whoever signs in next on that browser —
 * who would then be served the previous person's fleet, because every reader
 * prefers the cookie over the signed-in user's own linked fleets. With the
 * owner recorded, a cookie minted for someone else reads as absent, and the
 * callers fall back to the current user's fleets as they already do for a
 * missing cookie.
 *
 * This is not an authorisation boundary against the cookie's holder — anyone
 * who can set their own cookies already holds the token. It only stops a
 * credential from being inherited by a different account.
 */
export const FLEET_AUTH_OWNER_COOKIE = 'wr_fleet_auth_owner';
const ANON = 'anon';

/** ~30 days, matching the long-lived nature of fleet tokens. */
const COOKIE_MAX_AGE_SECONDS = 30 * 24 * 60 * 60;

/**
 * `session`: the caller's already-read session (the BFF reads it once per
 * request); left out, it's read here.
 */
async function currentOwner(session?: Session | null): Promise<string> {
  if (session !== undefined) return session?.user?.id || ANON;
  try {
    return (await auth())?.user?.id || ANON;
  } catch {
    return ANON;
  }
}

export async function setFleetAuthCookie(token: string, session?: Session | null): Promise<void> {
  const options = {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax' as const,
    path: '/',
    maxAge: COOKIE_MAX_AGE_SECONDS,
  };
  const owner = await currentOwner(session);
  const jar = await cookies();
  jar.set(FLEET_AUTH_COOKIE, token, options);
  jar.set(FLEET_AUTH_OWNER_COOKIE, owner, options);
}

export async function clearFleetAuthCookie(): Promise<void> {
  const jar = await cookies();
  jar.delete(FLEET_AUTH_COOKIE);
  jar.delete(FLEET_AUTH_OWNER_COOKIE);
}

/**
 * The fleet token, if it was minted for whoever is signed in now.
 *
 * A cookie from before owners were recorded counts as ANON: that keeps raw
 * token logins working across this change, while a signed-in user holding one
 * gets their own linked fleet adopted instead — once — since nothing says the
 * cookie was theirs.
 */
export async function getFleetAuthCookie(session?: Session | null): Promise<string | null> {
  const jar = await cookies();
  const token = jar.get(FLEET_AUTH_COOKIE)?.value;
  if (!token) return null;
  const owner = jar.get(FLEET_AUTH_OWNER_COOKIE)?.value || ANON;
  if (owner !== (await currentOwner(session))) return null;
  return token;
}

export interface LinkedFleetCredential {
  token: string;
  fleetId: string | null;
}

/**
 * Fallback credential for next-auth session users with no fleet cookie yet.
 *
 * The account's own provisioned fleet (users.fleet_token) wins: it has no
 * user_fleets row, so a fresh browser deep-linking into a fleet page used to
 * be asked for a token it already owned (audit F10). After that, the
 * preferred fleet linked in user_fleets, as the login page picks it
 * (preferProductionFleet): a sandbox-* fleet is never picked, even when it's
 * the only one; rows without a known fleet_id only when no known production
 * fleet exists. Returns null when there is no session or no usable fleet.
 * `skip`: tokens already found to be a Sandbox fleet's, so the next row is tried.
 */
export async function tokenFromUserFleets(skip: ReadonlySet<string> = new Set()): Promise<LinkedFleetCredential | null> {
  const primary = await primaryFleet();
  if (primary && !skip.has(primary.token)) return primary;

  let fleets: UserFleet[];
  try {
    fleets = await getUserFleets();
  } catch {
    return null;
  }
  if (!fleets.length) return null;
  // Never a Sandbox fleet; rows without a known fleet_id only when nothing better exists.
  const usable = fleets.filter((f) => !(f.fleet_id && isSandboxFleetId(f.fleet_id)) && !skip.has(f.fleet_token));
  const known = usable.filter((f) => f.fleet_id);
  const pick = (known.length ? known : usable)[0];
  if (!pick) return null;
  return { token: pick.fleet_token, fleetId: pick.fleet_id };
}

async function primaryFleet(): Promise<LinkedFleetCredential | null> {
  try {
    const session = await auth();
    if (!session?.user?.id) return null;
    const { rows } = await db().query(
      'SELECT fleet_id, fleet_token, fleet_token_enc FROM users WHERE id = $1',
      [session.user.id],
    );
    const row = rows[0];
    // A Sandbox fleet is never the account's production fleet (an unknown id is resolved and checked by the caller).
    if (typeof row?.fleet_id === 'string' && isSandboxFleetId(row.fleet_id)) return null;
    const token = readCred('users.fleet_token', session.user.id, row?.fleet_token ?? null, row?.fleet_token_enc ?? null);
    return token ? { token, fleetId: row.fleet_id ?? null } : null;
  } catch {
    return null;
  }
}
