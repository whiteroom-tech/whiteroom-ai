import 'server-only';

// The account's stored WhiteRoom credentials. Server-only: nothing here is a
// server action, so the browser can't call for a decrypted key or token. The
// one thing the Fleet key page may ask for is its own key, on Reveal
// (app/fleet-key/actions.ts).

import { auth } from '@/auth';
import { fleetHolders, fleetOwner, fleetOwners, lockFleetHolders } from '@/lib/control-auth';
import { plainUnlessSealed, readCred, sealCred } from '@/lib/cred-seal';
import { db } from '@/lib/db';
import { entitlementsV2Enabled } from '@/lib/entitlement-snapshot';
import { enqueueEntitlementSync, releaseFleet, syncEntitlementsToEngine } from '@/lib/entitlements';
import { FleetOwnershipUnavailableError, verifyFleetKey, verifyFleetOwnership } from '@/lib/fleet-ownership';
import { newTrialEndsAt } from '@/lib/plans';
import { afterFleetLinked, afterFleetReleased } from '@/lib/org-baseline-sync';
import { orgBaselineOn } from '@/lib/org-baseline-flag';

export interface UserProvisioning {
  apiKey: string | null;
  fleetId: string | null;
  fleetToken: string | null;
  byok: boolean;
  /** The stored API key exists but couldn't be decrypted: never mint a replacement (agents use the stored one). */
  apiKeyUnreadable: boolean;
}

/** Why provisioning was refused, for callers to act on (no message matching). */
export type ProvisioningResult =
  | { ok: true }
  | { ok: false; code: 'fleet_taken'; error: string }
  | { ok: false; code: 'changed'; error: string }
  /** The engine was briefly unavailable, so ownership couldn't be checked. Nothing was saved; try again. */
  | { ok: false; code: 'unavailable'; error: string };

const ENGINE_UNAVAILABLE = 'WhiteRoom was briefly unavailable. Try again in a moment.';
const KEY_REFUSED = 'This key doesn’t open that fleet. Use the key the fleet was set up with.';

/**
 * Org baseline rules: the fleet this account holds now, its token and the
 * account's org, read before a re-provisioning overwrites the token. If the
 * fleet is let go and nobody else holds it, its org rules come off with this
 * token (spec §5.3). Null with WR_ORG_BASELINE off, or when it can't be read.
 */
async function fleetBeforeChange(userId: string): Promise<{ fleetId: string; token: string | null; orgId: string | null } | null> {
  if (!orgBaselineOn()) return null;
  try {
    const { rows: [u] } = await db().query('SELECT fleet_id, fleet_token, fleet_token_enc FROM users WHERE id = $1', [userId]);
    if (!u?.fleet_id) return null;
    const { rows: [m] } = await db().query(`SELECT org_id FROM organization_members WHERE user_id = $1 AND status = 'active'`, [userId]);
    return { fleetId: u.fleet_id, token: readCred('users.fleet_token', userId, u.fleet_token ?? null, u.fleet_token_enc ?? null), orgId: m?.org_id ?? null };
  } catch {
    return null;
  }
}

async function requireUserId(): Promise<string> {
  const session = await auth();
  if (!session?.user?.id) throw new Error('Not authenticated');
  return session.user.id;
}

export async function getUserProvisioning(): Promise<UserProvisioning> {
  const userId = await requireUserId();
  const { rows } = await db().query(
    `SELECT api_key, api_key_enc, fleet_id, fleet_token, fleet_token_enc, byok FROM users WHERE id = $1`,
    [userId],
  );
  const row = rows[0];
  const apiKey = readCred('users.api_key', userId, row?.api_key ?? null, row?.api_key_enc ?? null);
  const fleetToken = readCred('users.fleet_token', userId, row?.fleet_token ?? null, row?.fleet_token_enc ?? null);
  return {
    apiKey,
    fleetId: row?.fleet_id ?? null,
    fleetToken,
    byok: row?.byok ?? false,
    apiKeyUnreadable: !apiKey && !!row?.api_key_enc,
  };
}

/**
 * `expectFleetId`: save only while the account's fleet is still this one
 * (null: none yet), else change nothing and answer `changed`. The home fleet
 * (lib/home-fleet-server.ts) uses it so two opens at once keep one fleet.
 */
export async function upsertUserProvisioning(input: {
  apiKey: string;
  fleetId: string;
  fleetToken: string | null;
}, opts: { expectFleetId?: string | null } = {}): Promise<ProvisioningResult> {
  const userId = await requireUserId();
  try {
    await verifyFleetOwnership(input?.fleetToken, input?.fleetId);
  } catch (e) {
    // A brief engine gap is a try-again answer, not a failed request.
    if (e instanceof FleetOwnershipUnavailableError) return { ok: false, code: 'unavailable', error: ENGINE_UNAVAILABLE };
    throw e;
  }
  if (typeof input.apiKey !== 'string' || !/^sk-wr-[a-zA-Z0-9_-]{16,128}$/.test(input.apiKey)) {
    throw new Error('Invalid dashboard credential.');
  }
  // Taking on a different fleet needs its current key too, not just its
  // token: every agent holds the token. A refusal answers like a fleet that's
  // taken, so a new account falls back to a fleet of its own. Asked before the
  // transaction, so no lock is held across the engine call; checked again
  // inside in case the account's fleet moved meanwhile.
  const { rows: [before] } = await db().query('SELECT fleet_id FROM users WHERE id = $1', [userId]);
  const needsKeyProof = (before?.fleet_id ?? null) !== input.fleetId;
  if (needsKeyProof) {
    try {
      await verifyFleetKey(input.apiKey, input.fleetId, input.fleetToken);
    } catch (e) {
      if (e instanceof FleetOwnershipUnavailableError) return { ok: false, code: 'unavailable', error: ENGINE_UNAVAILABLE };
      return { ok: false, code: 'fleet_taken', error: KEY_REFUSED };
    }
  }
  const session = await auth();
  const heldBefore = needsKeyProof ? await fleetBeforeChange(userId) : null;

  let oldFleetId: string | null = null;
  const v2 = entitlementsV2Enabled();
  // ENTITLEMENTS_V2=on: whether the provisioned fleet changed, and who owns
  // the fleet this account let go, when that's another account.
  let changed = false;
  let nextOwner: string | null = null;

  for (let attempt = 1; ; attempt++) {
    const client = await db().connect();
    try {
      await client.query('BEGIN');
      changed = false;
      nextOwner = null;
      // v2: the fleet this account lets go may move to another account, whose
      // outbox row is written here too, so both users rows are locked, in id
      // order, before any fleet lock (the same order as v1 and linking). Who
      // that is gets checked again under the fleet locks below.
      let lockedNext: string | null = null;
      if (v2) {
        const { rows: [seen] } = await client.query('SELECT fleet_id FROM users WHERE id = $1', [userId]);
        const guess = seen?.fleet_id && seen.fleet_id !== input.fleetId
          ? (await fleetOwners([seen.fleet_id], client, { notProvisionedBy: userId })).get(seen.fleet_id) ?? null : null;
        lockedNext = guess && guess !== userId ? guess : null;
        await client.query('SELECT id FROM users WHERE id = ANY($1::text[]) ORDER BY id FOR UPDATE', [[userId, lockedNext].filter(Boolean)]);
      } else {
        await client.query('SELECT id FROM users WHERE id = $1 FOR UPDATE', [userId]);
      }

      const { rows: current } = await client.query(
        'SELECT fleet_id FROM users WHERE id = $1',
        [userId],
      );
      oldFleetId = current[0]?.fleet_id ?? null;
      if (opts?.expectFleetId !== undefined && oldFleetId !== opts.expectFleetId) {
        await client.query('ROLLBACK');
        return { ok: false, code: 'changed', error: 'This account’s fleet changed meanwhile.' };
      }
      const fleetChanged = oldFleetId !== input.fleetId;
      // The fleet moved after the proof was judged unneeded: start over rather than take it on unproved.
      if (fleetChanged && !needsKeyProof) {
        await client.query('ROLLBACK');
        return { ok: false, code: 'changed', error: 'This account’s fleet changed meanwhile.' };
      }

      // An account may take on a fleet only when it doesn't already belong to
      // another account: a new fleet, or one whose owner (fleetOwner) is this
      // account, counting its own linked or legacy rows. Holding the fleet's
      // token isn't enough, since its agents hold it too. Re-saving the fleet
      // already provisioned here changes no ownership, so it skips the check.
      // The lock serialises this with linking (addUserFleet) for the fleet.
      if (fleetChanged) {
        // v2 also locks the fleet being let go (its owner changes below), both in id order.
        if (v2) for (const id of [input.fleetId, oldFleetId].filter((f): f is string => !!f).sort()) await lockFleetHolders(client, id);
        else await lockFleetHolders(client, input.fleetId);
        const owner = fleetOwner(await fleetHolders(input.fleetId, input.fleetToken as string, client));
        if (owner !== null && owner !== userId) {
          await client.query('ROLLBACK');
          return { ok: false, code: 'fleet_taken', error: 'This fleet already belongs to another account.' };
        }
        if (v2 && oldFleetId) {
          const next = (await fleetOwners([oldFleetId], client, { notProvisionedBy: userId })).get(oldFleetId) ?? null;
          nextOwner = next && next !== userId ? next : null;
          // Someone else than the account locked above: start over (rare: the
          // fleet's holders, or this account's fleet, changed in between).
          if (nextOwner && nextOwner !== lockedNext) {
            await client.query('ROLLBACK');
            if (attempt < 3) continue;
            throw new Error('Provisioning raced another change; try again.');
          }
        }
      }

      const apiKeyEnc = sealCred('users.api_key', userId, input.apiKey);
      const fleetTokenEnc = input.fleetToken ? sealCred('users.fleet_token', userId, input.fleetToken) : null;

      await client.query(
        `INSERT INTO users (id, email, name, api_key, fleet_id, fleet_token, api_key_enc, fleet_token_enc, trial_ends_at, fleet_provisioned_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, now(), now())
         ON CONFLICT (id) DO UPDATE SET
           fleet_provisioned_at = CASE WHEN users.fleet_id IS DISTINCT FROM EXCLUDED.fleet_id
                                       THEN now() ELSE users.fleet_provisioned_at END,
           api_key = EXCLUDED.api_key,
           fleet_id = EXCLUDED.fleet_id,
           fleet_token = EXCLUDED.fleet_token,
           api_key_enc = EXCLUDED.api_key_enc,
           fleet_token_enc = EXCLUDED.fleet_token_enc,
           updated_at = now()`,
        [
          userId, session?.user?.email ?? null, session?.user?.name ?? null,
          plainUnlessSealed(apiKeyEnc, input.apiKey), input.fleetId, plainUnlessSealed(fleetTokenEnc, input.fleetToken),
          apiKeyEnc, fleetTokenEnc,
          // Only on a new row (the update leaves it alone): the column's
          // database default is the old 90 days.
          newTrialEndsAt(),
        ],
      );
      await enqueueEntitlementSync(client, userId, 'provisioning_upsert');
      // v2: the fleet let go goes to its next holder, if any. Only rows are
      // written here (no entitlement lock is taken inside this transaction);
      // the new owner's row names the transfer for its next snapshot.
      if (v2 && fleetChanged) {
        changed = true;
        if (nextOwner) await enqueueEntitlementSync(client, nextOwner, 'fleet_transferred', [{ fleet: oldFleetId as string, from: userId, to: nextOwner }]);
      }
      await client.query('COMMIT');
      break;
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }

  // The provisioned fleet is always its account's own, so letting it go hands
  // it to the next holder's plan, or to starter limits when there's none.
  if (v2) {
    // Pushed after commit, one account at a time, each under its own
    // entitlement lock (never nested): this account first, then the new
    // owner, so their revisions are taken in that order. Order isn't needed
    // for correctness: the new owner's snapshot names the transfer, and the
    // engine never lets an old owner's later push revoke a fleet that now
    // belongs to someone else. Anything not acknowledged stays in the outbox.
    if (changed) {
      await syncEntitlementsToEngine(userId);
      if (nextOwner) await syncEntitlementsToEngine(nextOwner);
    }
  } else if (oldFleetId && oldFleetId !== input.fleetId) {
    await releaseFleet(oldFleetId);
  }
  // Org baseline rules, after the commit (each never fails the change): the
  // fleet let go loses this account's org rules and gets its next owner's,
  // then the fleet taken on gets this account's org's.
  if (oldFleetId !== input.fleetId) {
    if (oldFleetId && heldBefore?.fleetId === oldFleetId) {
      await afterFleetReleased(oldFleetId, { userId, orgId: heldBefore.orgId, token: heldBefore.token });
    }
    await afterFleetLinked(input.fleetId);
  }
  return { ok: true };
}
