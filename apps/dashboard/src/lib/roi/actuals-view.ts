import 'server-only';
import { monthToWire, recordableMonths, type ActualsView } from './actuals';
import { getLink, listMonths } from './actuals-store';
import { fleetAllowed, linkableFleets, ownerCredentialStored } from './fleet-access';
import { roiActualsOn } from './flag';

/**
 * The business case page's Actuals section, read once by its server component (Agent ROI MVP
 * §6, §7): the link, the person's access to that fleet now, the recorded months (readable even
 * with access lost) and the fleets they may link. Null while WR_ROI_ACTUALS is off. Fleet reads
 * that fail leave the section showing what the database holds; fleets is null then, not empty.
 */
export async function actualsView(userId: string, planId: string): Promise<ActualsView | null> {
  if (!roiActualsOn()) return null;
  try {
    return await readView(userId, planId);
  } catch {
    // The plan page still opens, without Actuals. Nothing about the plan or fleet in the log.
    console.warn('[roi] the business case actuals could not be read; left out');
    return null;
  }
}

async function readView(userId: string, planId: string): Promise<ActualsView> {
  const [link, months, fleets] = await Promise.all([
    getLink(userId, planId),
    listMonths(userId, planId),
    linkableFleets(userId).catch(() => null),
  ]);
  // A stored forecast that no longer passes the checks: shown as not linked, so it can be linked again.
  const linked = link && link.forecast ? { ...link, forecast: link.forecast } : null;
  // Whether access holds, and the owner's credential is still stored: nothing is decrypted to show the page.
  const access = linked ? await accessNow(userId, linked.fleetId) : null;
  return {
    link: linked && {
      fleetId: linked.fleetId,
      fleetLabel: fleets?.find((f) => f.id === linked.fleetId)?.label ?? linked.fleetId,
      agentIds: linked.agentIds,
      linkedAt: linked.linkedAt,
      forecast: linked.forecast,
    },
    access,
    months: months.map(monthToWire),
    fleets,
    recordable: recordableMonths(),
  };
}

async function accessNow(userId: string, fleetId: string): Promise<'ok' | 'lost' | 'unknown'> {
  const allowed = await fleetAllowed(userId, fleetId);
  if (allowed.kind === 'denied') return 'lost';
  if (allowed.kind === 'unavailable') return 'unknown';
  // No stored credential: a month's cost can't be read, so access can't be confirmed.
  return (await ownerCredentialStored(allowed.owner, fleetId).catch(() => false)) ? 'ok' : 'unknown';
}
