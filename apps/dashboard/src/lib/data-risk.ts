// Data and Risk's agent list (sidebar and Readiness spec Rev 8, section 8.5,
// read 1). With industry checks on it comes from the industry status read,
// with its contacts. With them off or not offered that read is refused
// (pack_off), so the list is the fleet's registered agents from fleet_report
// with names from agent_names_get, as Home reads them. That list leaves out
// agents seen only on calls, and the page then shows no register and no
// "Your risk" column.
//
// The page is the owner's, on a plan that includes it (section 8.4). That is
// checked on the server (checkDataRiskAccess) before any read here, with or
// without a pack on: the registered-agents reads go with the fleet's own
// token, which a teammate holds too, so they are never the check.
// No server-only imports.

import { reportStatuses } from '@/lib/home';
import type { OwnerReadRefusal } from '@/lib/agent-register-actions';
import type { PackStatusView } from '@/lib/pack-actions';
import type { FleetReport } from '@/lib/whiteroom/types';

export interface RiskAgent { agentId: string; name: string | null }

/**
 * What the agent list read came to, kept apart:
 * - `ok`, source `checks`: every evaluated agent, with the stored contacts as the industry status read gave them.
 * - `ok`, source `registered`: registered agents only. `namesRead` false: the names read gave nothing, so ids show.
 * - `reviewer`: the viewer reviews this fleet; the page is the owner's.
 * - `plan`: the fleet owner's plan doesn't include it.
 * - `hidden`: signed out, another fleet, or neither its owner nor a reviewer (a teammate with the fleet's token).
 * - `error`: a read or the access check failed.
 * Nothing is read for `reviewer`, `plan` or `hidden`.
 */
export type RiskAgentsLoad =
  | {
    kind: 'ok'; source: 'checks'; fleetId: string; agents: RiskAgent[];
    contacts: Record<string, { label: string; eligible: boolean }>; contactsPartial: boolean; contactsUnread: boolean;
  }
  | { kind: 'ok'; source: 'registered'; fleetId: string; agents: RiskAgent[]; namesRead: boolean }
  | { kind: 'reviewer'; error: string }
  | { kind: 'plan'; error: string }
  | { kind: 'hidden'; error: string }
  | { kind: 'error' };

const byName = (a: RiskAgent, b: RiskAgent) => (a.name ?? a.agentId).localeCompare(b.name ?? b.agentId) || (a.agentId < b.agentId ? -1 : a.agentId > b.agentId ? 1 : 0);

/** The fleet's registered agents, each once, by name then id. `names`: null when the names read gave nothing. */
export function registeredAgents(report: Pick<FleetReport, 'status'>, names: Record<string, string> | null): RiskAgent[] {
  return [...reportStatuses(report).keys()]
    .map((agentId) => ({ agentId, name: names && Object.hasOwn(names, agentId) && names[agentId] ? names[agentId] : null }))
    .sort(byName);
}

export interface RiskAgentReads {
  /** The server's owner and plan check (checkDataRiskAccess). */
  access: (fleetId: string) => Promise<{ ok: true; fleetId: string } | OwnerReadRefusal>;
  loadPackStatus: (fleetId: string, packId: string) => Promise<PackStatusView>;
  fleetReport: (fleetId: string) => Promise<(Pick<FleetReport, 'status' | 'fleetId'> & { error?: string })>;
  agentNamesGet: (fleetId: string) => Promise<Record<string, string> | null>;
}

async function loadRegistered(fleetId: string, reads: RiskAgentReads): Promise<RiskAgentsLoad> {
  // The names read fails on its own: ids still show.
  const [report, names] = await Promise.all([reads.fleetReport(fleetId).catch(() => null), reads.agentNamesGet(fleetId).catch(() => null)]);
  if (!report || report.error || !report.status || typeof report.status !== 'object') return { kind: 'error' };
  // A reply for another fleet is never shown.
  // The reply must name this fleet, as the status and footprint reads require.
  if (report.fleetId !== fleetId) return { kind: 'error' };
  return { kind: 'ok', source: 'registered', fleetId, agents: registeredAgents(report, names), namesRead: names !== null };
}

/**
 * The agent list for Data and Risk. `packId`: the industry pack that is on
 * for the fleet, or null when none is on or none is offered. The owner and
 * plan check comes first on both paths, and a refusal reads nothing. After
 * it, only a status read the engine refused as off (`hidden` with `off`)
 * falls back to the registered agents, so a pack turned off a moment ago
 * still gives a list. Any other refusal is a failed read.
 */
export async function loadRiskAgents(fleetId: string, packId: string | null, reads: RiskAgentReads): Promise<RiskAgentsLoad> {
  const access = await reads.access(fleetId).catch(() => null);
  if (!access) return { kind: 'error' };
  if (!access.ok) return access.kind === 'error' ? { kind: 'error' } : { kind: access.kind, error: access.error };
  // An answer for another fleet is never used.
  if (access.fleetId !== fleetId) return { kind: 'error' };
  if (packId === null) return loadRegistered(fleetId, reads);
  const view = await reads.loadPackStatus(fleetId, packId).catch(() => null);
  if (!view) return { kind: 'error' };
  if (!view.ok) {
    // Only the engine's own "off" answer: any other reason to hide is not a reason to list agents.
    if (view.kind === 'hidden' && view.off === true) return loadRegistered(fleetId, reads);
    return view.kind === 'plan' ? { kind: 'plan', error: view.error } : { kind: 'error' };
  }
  // The access check already said owner; a status read as a reviewer is not shown as the owner's.
  if (view.reviewer || view.status.fleetId !== fleetId) return { kind: 'error' };
  return {
    kind: 'ok', source: 'checks', fleetId,
    agents: view.status.agents.items.map((a) => ({ agentId: a.agentId, name: a.name })),
    contacts: view.contacts, contactsPartial: view.contactsPartial, contactsUnread: view.contactsUnread,
  };
}
