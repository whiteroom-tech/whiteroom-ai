// Overview's compliance mark reads, from the browser: plain requests to
// /api/fleet/readiness, as the page's other reads go to the BFF. Not server
// functions: the client sends those one at a time, so a slow status read
// would hold up every other one on the page. A failed request, or a reply
// that isn't the read's answer, throws; the caller shows a failed read.

import type { OwnerReadRefusal, RegisterSummaryView } from '@/lib/agent-register-actions';
import type { PackStatusView } from '@/lib/pack-actions';
import { packStatusAt, sharedPackStatus } from '@/lib/pack-status-shared';

/** How many of these reads one account may make a minute (the route counts them). Overview asks three a refresh; this leaves room for several open tabs. */
export const READINESS_READS_PER_MINUTE = 60;

async function get<T extends { ok: boolean }>(fleetId: string, read: string, pack?: string): Promise<T> {
  const q = new URLSearchParams({ fleet_id: fleetId, read });
  if (pack) q.set('pack', pack);
  const res = await fetch(`/api/fleet/readiness?${q}`, { cache: 'no-store', credentials: 'same-origin' });
  const body: unknown = await res.json();
  if (!body || typeof body !== 'object' || typeof (body as { ok?: unknown }).ok !== 'boolean') throw new Error('readiness read failed');
  return body as T;
}

export interface ReadinessReads {
  /** The fleet's owner, on a plan that includes it: asked before anything shows. */
  access: (fleetId: string) => Promise<{ ok: true; fleetId: string } | OwnerReadRefusal>;
  summary: (fleetId: string) => Promise<RegisterSummaryView>;
  /** `fresh`: not a shared reply (Refresh, a new agent). */
  status: (fleetId: string, packId: string, fresh?: boolean) => Promise<PackStatusView>;
  /** When the status just given was asked for, if it came from the shared read; 0 or absent: now. */
  statusAt?: (fleetId: string, packId: string) => number;
}

export const READINESS_READS: ReadinessReads = {
  access: (fleetId) => get(fleetId, 'access'),
  summary: (fleetId) => get(fleetId, 'summary'),
  // The read Compliance checks and Data and Risk share (lib/pack-status-shared.ts).
  status: (fleetId, packId, fresh) => sharedPackStatus(fleetId, packId, 'owner', 1, () => get(fleetId, 'status', packId), fresh),
  statusAt: (fleetId, packId) => packStatusAt(fleetId, packId, 'owner', 1),
};
