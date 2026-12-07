'use client';

import { useEffect, useState } from 'react';
import { jobOutcomes } from '@/lib/whiteroom/client';

export type JobCounts = { success: number; failure: number };

/**
 * Agent detail › Jobs (Agent Health item 3): what the customer's system
 * reported for this agent's jobs in the last 7 days, for the Runs tile's
 * "84% of reported jobs succeeded" caption and its Table view rows. Null when nothing was
 * reported, on engines without outcomes, and when the read fails: the
 * caption and rows are then left out. WhiteRoom verifies nothing: it shows
 * what was reported.
 */
export function useJobOutcomes(fleetId: string, agentId: string, authKey?: string, preview?: JobCounts | null): JobCounts | null {
  const [counts, setCounts] = useState<JobCounts | null>(preview ?? null);

  useEffect(() => {
    if (preview !== undefined) return;
    let live = true;
    setCounts(null);
    jobOutcomes(fleetId, agentId, authKey).then(
      (all) => { if (live) setCounts(all?.[agentId] ?? null); },
      () => { if (live) setCounts(null); },
    );
    return () => { live = false; };
  }, [fleetId, agentId, authKey, preview]);

  return counts && counts.success + counts.failure > 0 ? counts : null;
}

/** Whole percent of jobs that succeeded. */
export function jobsPct(c: JobCounts): number {
  const total = c.success + c.failure;
  return total > 0 ? Math.round((100 * c.success) / total) : 0;
}

/** The jobs caption's tone: warn once a fifth of jobs failed; null when nothing was reported (no caption). */
export function jobsTone(c: JobCounts | null): 'ok' | 'warn' | null {
  const total = c ? c.success + c.failure : 0;
  return c && total > 0 ? (c.failure / total >= 0.2 ? 'warn' : 'ok') : null;
}
