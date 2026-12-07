// Overview's owner line: each agent's contact, read for the fleet's owner only.

/** The fleet's contacts as Home shows them. */
export type FleetOwners = { owners: Record<string, { label: string; eligible: boolean }>; partial: boolean };

/** The line under an agent's name: its contact, or the owner when none is set. */
export function ownerText(o: FleetOwners, agentId: string): string {
  const c = Object.hasOwn(o.owners, agentId) ? o.owners[agentId] : undefined;
  if (!c) return o.partial ? 'Owner not checked' : 'Owner: you';
  return c.eligible ? `Owner: ${c.label}` : `Owner: ${c.label}, no longer eligible`;
}
