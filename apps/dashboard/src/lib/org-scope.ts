// Which agents the org console's risk and compliance counts take in, in one
// place for Overview, Controls and Risk and compliance.

import type { OverviewAgent } from '@/lib/org-overview';

/** The agents Risk and compliance rates: named (unnamed calls have no register entry) and not retired. */
export const rated = (agents: readonly OverviewAgent[]) => agents.filter((a) => a.agentId !== null && !a.retired);

/** When an agent was last tested, in ms; null when it never was or the date doesn't parse. */
export function testedAt(on: string | null): number | null {
  const at = on ? Date.parse(on) : NaN;
  return Number.isNaN(at) ? null : at;
}
