// Data and Risk's agent list (sidebar and Readiness spec Rev 8, section 8.5,
// read 1). With industry checks on it comes from the industry status read,
// with its contacts. With them off or not offered that read is refused
// (pack_off), so the list is the fleet's registered agents from fleet_report
// with names from agent_names_get, as Home reads them. That list leaves out
// agents seen only on calls, and the page then shows no register and no
// "Your risk" column. No server-only imports.

import { reportStatuses } from '@/lib/home';
import type { PackStatusView } from '@/lib/pack-actions';
import type { FleetReport } from '@/lib/whiteroom/types';

export interface RiskAgent { agentId: string; name: string | null }

/**
 * What the agent list read came to, kept apart:
 * - `ok`, source `checks`: every evaluated agent, with the stored contacts as the industry status read gave them.
 * - `ok`, source `registered`: registered agents only. `namesRead` false: the names read gave nothing, so ids show.
 * - `reviewer`: the viewer reviews this fleet; the page is the owner's.
 * - `plan`: the fleet owner's plan doesn't include it.
 * - `error`: a read failed.
 */
export type RiskAgentsLoad =
  | {
    kind: 'ok'; source: 'checks'; fleetId: string; agents: RiskAgent[];
    contacts: Record<string, { label: string; eligible: boolean }>; contactsPartial: boolean; contactsUnread: boolean;
  }
  | { kind: 'ok'; source: 'registered'; fleetId: string; agents: RiskAgent[]; namesRead: boolean }
  | { kind: 'reviewer' }
  | { kind: 'plan'; error: string }
  | { kind: 'error' };

const byName = (a: RiskAgent, b: RiskAgent) => (a.name ?? a.agentId).localeCompare(b.name ?? b.agentId) || (a.agentId < b.agentId ? -1 : a.agentId > b.agentId ? 1 : 0);

/** The fleet's registered agents, each once, by name then id. `names`: null when the names read gave nothing. */
export function registeredAgents(report: Pick<FleetReport, 'status'>, names: Record<string, string> | null): RiskAgent[] {
  return [...reportStatuses(report).keys()]
    .map((agentId) => ({ agentId, name: names && Object.hasOwn(names, agentId) && names[agentId] ? names[agentId] : null }))
    .sort(byName);
}

export interface RiskAgentReads {
  loadPackStatus: (fleetId: string, packId: string) => Promise<PackStatusView>;
  fleetReport: (fleetId: string) => Promise<(Pick<FleetReport, 'status'> & { fleetId?: string; error?: string })>;
  agentNamesGet: (fleetId: string) => Promise<Record<string, string> | null>;
}

async function loadRegistered(fleetId: string, reads: RiskAgentReads): Promise<RiskAgentsLoad> {
  // The names read fails on its own: ids still show.
  const [report, names] = await Promise.all([reads.fleetReport(fleetId).catch(() => null), reads.agentNamesGet(fleetId).catch(() => null)]);
  if (!report || report.error || !report.status || typeof report.status !== 'object') return { kind: 'error' };
  // A reply for another fleet is never shown.
  if (report.fleetId !== undefined && report.fleetId !== fleetId) return { kind: 'error' };
  return { kind: 'ok', source: 'registered', fleetId, agents: registeredAgents(report, names), namesRead: names !== null };
}

/**
 * The agent list for Data and Risk. `packId`: the industry pack that is on
 * for the fleet, or null when none is on or none is offered. A status read
 * that is refused as off (`hidden`) falls back to the registered agents, so a
 * pack turned off a moment ago still gives a list.
 */
export async function loadRiskAgents(fleetId: string, packId: string | null, reads: RiskAgentReads): Promise<RiskAgentsLoad> {
  if (packId === null) return loadRegistered(fleetId, reads);
  const view = await reads.loadPackStatus(fleetId, packId).catch(() => null);
  if (!view) return { kind: 'error' };
  if (!view.ok) {
    if (view.kind === 'hidden') return loadRegistered(fleetId, reads);
    return view.kind === 'plan' ? { kind: 'plan', error: view.error } : { kind: 'error' };
  }
  if (view.reviewer) return { kind: 'reviewer' };
  return {
    kind: 'ok', source: 'checks', fleetId,
    agents: view.status.agents.items.map((a) => ({ agentId: a.agentId, name: a.name })),
    contacts: view.contacts, contactsPartial: view.contactsPartial, contactsUnread: view.contactsUnread,
  };
}
