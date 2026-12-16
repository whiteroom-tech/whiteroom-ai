'use client';

import { useContext, useEffect, useState } from 'react';
import { usePathname } from 'next/navigation';
import { useSharedFleetAuth } from '@/hooks/useFleetAuth';
import { usePacks } from '@/hooks/usePacks';
import { ROUTES, isUnder } from '@/lib/routes';
import type { PacksLoad } from '@/lib/packs';
import type { NavCaps } from '@/components/nav-items';
import { BusinessCaseOn } from '@/lib/business-case-nav';

/**
 * Whether the nav offers Compliance checks (Rev 8, section 3). Shown when
 * the engine ships a pack for this fleet and the viewer owns it (on or off,
 * on any plan: the page says what the plan allows), and when that read
 * failed, since a failure isn't "not offered" and the page says what went
 * wrong. Hidden while the read is out, for an engine without packs, packs off
 * for the fleet, and anyone who isn't its owner (a fleet-key session, a
 * teammate). Always shown on the page itself, so a reviewer's link keeps its
 * item. Hiding it never stands in for the page's own server check.
 */
export function complianceShown(load: PacksLoad, onPage: boolean): boolean {
  return onPage || load.kind === 'ok' || load.kind === 'error';
}

/**
 * Whether the nav offers Data and Risk (Rev 8, sections 3 and 8.4). The page
 * is the owner's, with or without a pack, on any plan (the page says what the
 * plan allows). The packs read goes through only for the fleet's owner, so:
 * shown once it answers (packs offered, on or off, or none offered) and when
 * it failed, since a failure isn't "not the owner"; hidden while it is out
 * and for anyone the dashboard refused (a fleet-key session, a teammate).
 * Always shown on the page itself. The page's own server check decides.
 */
export function dataRiskShown(load: PacksLoad, onPage: boolean): boolean {
  return onPage || load.kind === 'ok' || load.kind === 'error' || (load.kind === 'hidden' && !load.unsure);
}

/** Fired in this tab by broadcastAuthChange (hooks/useFleetAuth) after a sign-in or sign-out; other tabs hear wr_auth_ping. */
export const AUTH_CHANGED_EVENT = 'wr:auth-changed';

/**
 * The fleet session's fleet, for a nav outside a FleetAuthProvider whose page
 * doesn't say which fleet it shows (Organization). One read is shared while it
 * is in flight; only a read that named a fleet is kept, so a 401, an error or
 * an odd reply is asked again next time. A sign-in or sign-out forgets it.
 */
let sessionFleetRead: Promise<string | null> | null = null;
export function readSessionFleet(): Promise<string | null> {
  if (sessionFleetRead) return sessionFleetRead;
  const read: Promise<string | null> = fetch('/api/fleet/session', { method: 'GET', credentials: 'same-origin', cache: 'no-store' })
    .then(async (res) => (res.ok ? ((await res.json()) as { fleetId?: unknown }).fleetId : null))
    .then((id) => (typeof id === 'string' && id ? id : null))
    .catch(() => null);
  sessionFleetRead = read;
  // Not kept unless it named a fleet. Only this read is dropped: a newer one started since stays.
  void read.then((id) => { if (id === null && sessionFleetRead === read) sessionFleetRead = null; });
  return read;
}
/** Forget the shared read (after a sign-in or sign-out, and in tests). */
export function forgetSessionFleet(): void { sessionFleetRead = null; }

/**
 * The session's fleet for the nav, when `active`. It only reads: signing out
 * or switching fleet stays the fleet pages' job. It reads again after a
 * sign-in or sign-out, in this tab (AUTH_CHANGED_EVENT) or another
 * (wr_auth_ping).
 */
function useSessionFleet(active: boolean): string | null {
  const [fleetId, setFleetId] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!active) return;
    let live = true;
    void readSessionFleet().then((id) => { if (live) setFleetId(id); });
    return () => { live = false; };
  }, [active, attempt]);
  useEffect(() => {
    if (!active) return;
    const again = () => { forgetSessionFleet(); setAttempt((a) => a + 1); };
    const onStorage = (e: StorageEvent) => { if (e.key === null || e.key === 'wr_auth_ping') again(); };
    window.addEventListener('storage', onStorage);
    window.addEventListener(AUTH_CHANGED_EVENT, again);
    return () => { window.removeEventListener('storage', onStorage); window.removeEventListener(AUTH_CHANGED_EVENT, again); };
  }, [active]);
  return active ? fleetId : null;
}

/**
 * What the nav shows, from one packs_get per fleet shared with the
 * Compliance checks page (usePacks): the nav adds no read of its own there,
 * and never starts that page's heavier reads. Its fleet, in order:
 * - inside a FleetAuthProvider (the fleet pages, Settings): that session's fleet, once checked;
 * - `pageFleet`, when the page says which fleet it shows (Fleet key, from its
 *   own provisioning): no session read, so nothing races its sign-in; null
 *   while it has none;
 * - otherwise (Organization) the session's fleet (useSessionFleet), else the
 *   one last stored, `storedFleet`.
 * A new fleet starts hidden, so nothing of the last fleet's shows.
 */
export function useNavCaps(storedFleet: string | null, pageFleet?: string | null): NavCaps {
  const pathname = usePathname();
  const auth = useSharedFleetAuth();
  const sessionFleet = useSessionFleet(auth === null && pageFleet === undefined);
  const fleetId = auth ? (auth.status === 'authenticated' ? auth.fleetId : null) : pageFleet !== undefined ? pageFleet : (sessionFleet ?? storedFleet);
  const { load } = usePacks(fleetId);
  const businessCase = useContext(BusinessCaseOn);
  return { compliance: complianceShown(load, isUnder(pathname, ROUTES.compliance)), dataRisk: dataRiskShown(load, isUnder(pathname, ROUTES.dataRisk)), businessCase };
}
