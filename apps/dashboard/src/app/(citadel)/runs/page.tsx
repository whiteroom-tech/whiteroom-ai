import { Suspense } from 'react';
import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { planRetentionDays } from '@/lib/plan-retention';
import { RunsTable } from '@/components/runs/RunsTable';
import { AuditTrailView, AuditViewSwitch } from '@/components/audit/AuditTrailView';
import { auditViewFromParam, complianceRedirectOf } from '@/lib/audit-view';

export const metadata: Metadata = { title: 'Audit' };

export default async function RunsPage({ searchParams }: { searchParams: Promise<{ [key: string]: string | string[] | undefined }> }) {
  const params = await searchParams;
  // The raw view first: Industry checks moved to /compliance (307, so a rollback still works).
  const moved = complianceRedirectOf(params);
  if (moved) redirect(moved);
  const view = auditViewFromParam(params.view);
  return (
    <Suspense>
      {view === 'trail'
        ? <AuditTrailView />
        : <RunsTable retentionDays={await planRetentionDays()} viewSwitch={<AuditViewSwitch view="runs" />} />}
    </Suspense>
  );
}
