'use server';

// What the Fleet key page may ask the server for. Both act only for the
// signed-in account and take nothing from the page.

import { auth } from '@/auth';
import { getUserProvisioning } from '@/lib/users';
import { FLEET_LOAD_ERROR, fleetKeyDeps, openFleetKeyFor, type FleetKeyOpen } from './open';

/** Sets the account's fleet up (or checks it) and answers with what the page shows: never a key or a token. */
export async function openFleetKey(): Promise<FleetKeyOpen> {
  try {
    const user = (await auth())?.user;
    if (!user?.id) return { kind: 'error', error: FLEET_LOAD_ERROR };
    return await openFleetKeyFor(user.email || '', fleetKeyDeps(user.id));
  } catch {
    // The reason can carry engine or database detail: not logged, not shown.
    console.error('[fleet-key] open failed');
    return { kind: 'error', error: FLEET_LOAD_ERROR };
  }
}

/** Reveal: the signed-in account's own fleet key, or null when it can't be read now. */
export async function revealFleetKey(): Promise<string | null> {
  try {
    return (await getUserProvisioning()).apiKey;
  } catch {
    return null;
  }
}
