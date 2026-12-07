'use client';

import { useEffect, useState } from 'react';
import { jobOutcomes } from '@/lib/whiteroom/client';

export type JobCounts = { success: number; failure: number };

/**
 * Agent detail › Jobs (Agent Health item 3): what the customer's system
 * reported for this agent's jobs in the last 7 days, for the Last 7 days
 * card's Jobs bar. Null when nothing was reported, on engines without
 * outcomes, and when the read fails: the bar is then left out. WhiteRoom
 * verifies nothing: it shows what was reported.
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

/** The Jobs line in words (the bar's name and its Table view), or null when nothing was reported. Warn tone once a fifth of jobs failed. */
export function jobsLine(c: JobCounts | null): { text: string; tone: 'ok' | 'warn' } | null {
  if (!c) return null;
  const total = c.success + c.failure;
  if (total === 0) return null;
  const pct = jobsPct(c);
  return { text: `${c.success} of ${total} succeeded (${pct}%) · last 7 days · reported by your system`, tone: c.failure / total >= 0.2 ? 'warn' : 'ok' };
}
