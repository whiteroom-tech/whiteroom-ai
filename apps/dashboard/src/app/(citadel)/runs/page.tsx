import { Suspense } from 'react';
import type { Metadata } from 'next';
import { planRetentionDays } from '@/lib/plan-retention';
import { RunsTable } from '@/components/runs/RunsTable';
import { AuditTrailView, AuditViewSwitch } from '@/components/audit/AuditTrailView';
import { auditViewFromParam } from '@/lib/audit-view';

export const metadata: Metadata = { title: 'Audit' };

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
