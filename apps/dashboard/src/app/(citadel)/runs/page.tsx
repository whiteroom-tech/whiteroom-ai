import { Suspense } from 'react';
import type { Metadata } from 'next';
import { planRetentionDays } from '@/lib/plan-retention';
import { RunsTable } from '@/components/runs/RunsTable';
import { AuditTrailView, AuditViewSwitch, auditViewFromParam } from '@/components/audit/AuditTrailView';

export const metadata: Metadata = { title: 'Audit' };

// Audit (nav key `runs`; the route stays /runs). Runs is the default view, so
// /runs links with their own query (?show=rules&day=…) still open it;
// ?view=trail is the Audit trail. README › Screens › 2a: RunsTable falls back
// to the event feed while the engine has no list_runs. The plan's history
// length bounds its date pickers.
export default async function RunsPage({ searchParams }: { searchParams: Promise<{ [key: string]: string | string[] | undefined }> }) {
  const view = auditViewFromParam((await searchParams).view);
  return (
    <Suspense>
      {view === 'trail'
        ? <AuditTrailView />
        : <RunsTable retentionDays={await planRetentionDays()} viewSwitch={<AuditViewSwitch view="runs" />} />}
    </Suspense>
  );
}
