'use client';

import { useEffect, useState } from 'react';
import { usePathname } from 'next/navigation';
import { useSharedFleetAuth } from '@/hooks/useFleetAuth';
import { usePacks } from '@/hooks/usePacks';
import { ROUTES, isUnder } from '@/lib/routes';
import type { PacksLoad } from '@/lib/packs';
import type { NavCaps } from '@/components/nav-items';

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

/** The fleet session's fleet, read once per page load and shared by every nav outside a FleetAuthProvider. */
let sessionFleetRead: Promise<string | null> | null = null;
function readSessionFleet(): Promise<string | null> {
  sessionFleetRead ??= fetch('/api/fleet/session', { method: 'GET', credentials: 'same-origin', cache: 'no-store' })
    .then(async (res) => (res.ok ? ((await res.json()) as { fleetId?: unknown }).fleetId : null))
    .then((id) => (typeof id === 'string' && id ? id : null))
    .catch(() => null);
  // A failed or empty read isn't kept: the next page (or a sign-in in another tab) asks again.
  void sessionFleetRead.then((id) => { if (id === null) sessionFleetRead = null; });
  return sessionFleetRead;
}
/** Test hook: forget the shared read. */
export function _forgetSessionFleet(): void { sessionFleetRead = null; }

/**
 * Outside a FleetAuthProvider (Fleet key, Settings, Organization) the nav
 * learns the fleet from the same session check the fleet pages make, so it
 * offers the same items there. It only reads: signing out or switching stays
 * the fleet pages' job. A sign-in or sign-out in another tab (wr_auth_ping)
 * reads again.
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
    const onStorage = (e: StorageEvent) => { if (e.key === null || e.key === 'wr_auth_ping') { sessionFleetRead = null; setAttempt((a) => a + 1); } };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [active]);
  return active ? fleetId : null;
}

/**
 * What the nav shows, from one packs_get per fleet shared with the
 * Compliance checks page (usePacks): the nav adds no read of its own there,
 * and never starts that page's heavier reads. Inside a fleet session
 * (FleetAuthProvider) its fleet, once checked; elsewhere (Fleet key,
 * Settings, Organization) the session's fleet, else the one last stored,
 * `storedFleet`. A new fleet starts hidden, so nothing of the last fleet's shows.
 */
export function useNavCaps(storedFleet: string | null): NavCaps {
  const pathname = usePathname();
  const auth = useSharedFleetAuth();
  const sessionFleet = useSessionFleet(auth === null);
  const fleetId = auth ? (auth.status === 'authenticated' ? auth.fleetId : null) : (sessionFleet ?? storedFleet);
  const { load } = usePacks(fleetId);
  return { compliance: complianceShown(load, isUnder(pathname, ROUTES.compliance)), dataRisk: dataRiskShown(load, isUnder(pathname, ROUTES.dataRisk)) };
}
