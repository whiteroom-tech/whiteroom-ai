'use client';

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

/**
 * What the nav shows, from one packs_get per fleet shared with the
 * Compliance checks page (usePacks): the nav adds no read of its own there,
 * and never starts that page's heavier reads. Inside a fleet session
 * (FleetAuthProvider) its fleet, once checked; elsewhere (Fleet key,
 * Organization) the fleet last signed in to, `storedFleet`. A new fleet
 * starts hidden, so nothing of the last fleet's shows.
 */
export function useNavCaps(storedFleet: string | null): NavCaps {
  const pathname = usePathname();
  const auth = useSharedFleetAuth();
  const fleetId = auth ? (auth.status === 'authenticated' ? auth.fleetId : null) : storedFleet;
  const { load } = usePacks(fleetId);
  return { compliance: complianceShown(load, isUnder(pathname, ROUTES.compliance)), dataRisk: dataRiskShown(load, isUnder(pathname, ROUTES.dataRisk)) };
}
