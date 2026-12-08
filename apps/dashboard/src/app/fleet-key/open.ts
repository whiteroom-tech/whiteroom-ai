import 'server-only';

// Opening Fleet key, on the server. The account's fleet key and fleet token
// are read, checked with the engine and saved here; the browser gets the fleet
// id and a masked key, never either credential (audit S01). The key itself is
// sent only when Reveal asks for it (actions.ts).

import { generateApiKey, isSandboxFleetId } from '@/lib/fleet-helpers';
import { setFleetAuthCookie } from '@/lib/fleet-session';
import { ensureHomeFleet } from '@/lib/home-fleet';
import type { HomeFleetResult } from '@/lib/home-fleet-shared';
import { rateLimitHeaders } from '@/lib/rate-limit-headers';
import { getUserProvisioning, upsertUserProvisioning, type UserProvisioning } from '@/lib/users';
import { claimFleet, createFleet, fleetProvisioned, isAuthError, registerAgent, tokenLogin } from '@/lib/whiteroom/client';
import { finishSignIn, resyncFleetToken } from './provision';

/** What the page gets. No key, no token. */
export type FleetKeyOpen =
  | {
    kind: 'ready';
    fleetId: string;
    isNew: boolean;
    /** "sk-wr-…7f3a": enough to recognise the key. */
    keyMask: string;
    /** The home fleet replaced one retired after 30 idle days. */
    homeCleared: boolean;
  }
  | { kind: 'over_cap'; opensAt: string }
  /** `clearedFleet`: the home fleet that replaced a retired one before the error, so its line still shows after Retry. */
  | { kind: 'error'; error: string; clearedFleet?: string };

export const FLEET_LOAD_ERROR = 'Could not load your fleet. Please reload and try again.';
export const KEY_UNREADABLE_ERROR = 'We couldn’t load your fleet key right now. Your agents are not affected. Try again in a few minutes.';

/** "sk-wr-…7f3a": enough to recognise the key without showing it. */
export function maskKey(key: string): string {
  return key.length > 12 ? `${key.slice(0, 6)}…${key.slice(-4)}` : '••••';
}

function emailToFleetId(email: string): string {
  return email.replace(/[^a-zA-Z0-9]/g, '-').toLowerCase();
}

export interface FleetKeyDeps {
  provisioning: () => Promise<UserProvisioning>;
  ensureHomeFleet: () => Promise<HomeFleetResult>;
  createFleet: (fleetId: string, apiKey: string) => ReturnType<typeof createFleet>;
  upsertUserProvisioning: typeof upsertUserProvisioning;
  /** Whether this token still opens this fleet: no (the engine refuses it), or unknown (it couldn't be asked, or it names another fleet). */
  tokenWorks: (token: string, fleetId: string) => Promise<'yes' | 'no' | 'unknown'>;
  registerAgent: (fleetId: string, apiKey: string) => Promise<{ fleetToken?: string }>;
  claimFleet: (fleetId: string, apiKey: string) => Promise<{ fleetToken?: string }>;
  /** Points this browser's fleet session at the account's fleet. */
  setSession: (token: string) => Promise<void>;
  newApiKey: () => string;
}

/**
 * `userId`: the engine counts these calls against the signed-in user, not the
 * dashboard's shared address, as it did when they came from the browser.
 */
export function fleetKeyDeps(userId: string): FleetKeyDeps {
  const opts = () => ({ headers: rateLimitHeaders(userId) });
  return {
    provisioning: getUserProvisioning,
    ensureHomeFleet,
    createFleet: (fleetId, apiKey) => createFleet(fleetId, apiKey, opts()),
    upsertUserProvisioning,
    tokenWorks: async (token, fleetId) => {
      try {
        const r = await tokenLogin(token, opts());
        if (!(r.success && r.report)) return 'no';
        // A token that opens another fleet is neither adopted nor replaced.
        return r.fleetId === fleetId ? 'yes' : 'unknown';
      } catch (e) {
        return isAuthError(e) ? 'no' : 'unknown';
      }
    },
    registerAgent: (fleetId, apiKey) => registerAgent(fleetId, apiKey, opts()),
    claimFleet: (fleetId, apiKey) => claimFleet(fleetId, apiKey, opts()),
    setSession: (token) => setFleetAuthCookie(token),
    newApiKey: generateApiKey,
  };
}

export async function openFleetKeyFor(email: string, deps: FleetKeyDeps): Promise<FleetKeyOpen> {
  let provisioning = await deps.provisioning();
  // A key that's stored but can't be decrypted right now must never be
  // replaced: minting a new one would cut off every agent using the old one.
  if (provisioning.apiKeyUnreadable) return { kind: 'error', error: KEY_UNREADABLE_ERROR };

  // A Free account's fleet is its home fleet, never the email-derived one:
  // with the home fleet not made, or the plan unknown and no fleet yet, nothing is made here.
  const home = await deps.ensureHomeFleet();
  if (home.kind === 'failed' || (home.kind === 'unknown' && !provisioning.fleetId)) return { kind: 'error', error: FLEET_LOAD_ERROR };
  if (home.kind === 'over_cap') return { kind: 'over_cap', opensAt: home.opensAt };
  if (home.kind === 'ready' && home.fleetId !== provisioning.fleetId) provisioning = await deps.provisioning();
  // Rides on an error too: the page remembers it, so the cleared line still shows after Retry.
  const clearedFleet = home.kind === 'ready' && home.cleared ? { clearedFleet: home.fleetId } : {};

  // The fleet is fixed once provisioned. Deriving it from the email on every
  // load meant an email change silently provisioned a new, empty fleet and
  // revoked the old one's entitlement (audit F11).
  let fleetId = provisioning.fleetId ?? emailToFleetId(email);
  const isNew = !provisioning.apiKey || (home.kind === 'ready' && home.firstFleet);
  const apiKey = provisioning.apiKey ?? deps.newApiKey();
  let fleetToken = provisioning.fleetToken;

  // The fleet is asserted on every load, not just the first sign-in:
  // create_fleet is idempotent, and it brings back a fleet that went missing
  // (data loss, an engine outage during a first sign-in) instead of leaving
  // the account stuck. fleetProvisioned() explains why the answer is read by
  // its token rather than its error field. Never register_agent here: that
  // would invent a placeholder agent.
  let registered = false;
  let regError = '';
  // No answer at all: the engine is down or unreachable.
  let unreachable = false;
  try {
    const res = await deps.createFleet(fleetId, apiKey);
    if (fleetProvisioned(res)) {
      fleetToken = res.fleetToken;
      registered = true;
    } else {
      regError = res.error ?? 'unknown error';
    }
  } catch (err) {
    regError = err instanceof Error ? err.message : 'network error';
    unreachable = true;
  }

  // Fallback fleet, the save and its refusals: provision.ts.
  const outcome = await finishSignIn(
    { apiKey, fleetId, fleetToken, registered, regError, isNew, stored: { fleetId: provisioning.fleetId, fleetToken: provisioning.fleetToken } },
    { upsertUserProvisioning: deps.upsertUserProvisioning, createFleet: deps.createFleet },
  );
  if (outcome.kind === 'error') return { ...outcome, ...clearedFleet };
  ({ fleetId, fleetToken } = outcome);

  // The engine handed this token over just now (create_fleet, or the fallback
  // fleet's), or it is the stored one and still has to be checked. With the
  // engine unreachable there is nobody to ask, so the page doesn't wait on it.
  let tokenGood = outcome.fromEngine;
  if (!tokenGood && !isNew && fleetToken && !unreachable) {
    const works = await deps.tokenWorks(fleetToken, fleetId);
    tokenGood = works === 'yes';
    // Only a token the engine refuses means the fleet needs registering again.
    // When the engine couldn't be asked, nothing is changed.
    if (works === 'no') {
      let fresh: string | null = null;
      try {
        fresh = (await deps.registerAgent(fleetId, apiKey)).fleetToken || null;
      } catch { /* claim_fleet is tried next */ }
      if (!fresh) {
        try {
          fresh = (await deps.claimFleet(fleetId, apiKey)).fleetToken || null;
        } catch { /* the page still opens; its key lists say what failed */ }
      }
      if (fresh) {
        const resynced = await resyncFleetToken({ apiKey, fleetId, fleetToken: fresh }, deps.upsertUserProvisioning);
        if (resynced.kind === 'error') return { ...resynced, ...clearedFleet };
        fleetToken = fresh;
        tokenGood = true;
      }
    }
  }

  // This browser's fleet session is the account's own fleet: the page's key
  // lists and changes ride on it. A Sandbox fleet's token never opens the
  // production pages, and a token not known to work is never adopted.
  if (fleetToken && tokenGood && !isSandboxFleetId(fleetId)) await deps.setSession(fleetToken);

  // A key made in this call but not saved (the engine didn't take it) is nobody's key: no mask of it.
  const keyStored = !!provisioning.apiKey || outcome.fromEngine;
  return { kind: 'ready', fleetId, isNew, keyMask: keyStored ? maskKey(apiKey) : '••••', homeCleared: home.kind === 'ready' && home.cleared };
}
