import { Suspense } from 'react';
import type { Metadata } from 'next';
import { planRetentionDays } from '@/lib/plan-retention';
import { RunsTable } from '@/components/runs/RunsTable';
import { AuditTrailView, AuditViewSwitch } from '@/components/audit/AuditTrailView';
import { IndustryChecksView } from '@/components/audit/IndustryChecks';
import { auditViewFromParam } from '@/lib/audit-view';

export const metadata: Metadata = { title: 'Audit' };

export default async function RunsPage({ searchParams }: { searchParams: Promise<{ [key: string]: string | string[] | undefined }> }) {
  const view = auditViewFromParam((await searchParams).view);
  return (
    <Suspense>
      {view === 'trail'
        ? <AuditTrailView />
        : view === 'industry'
          ? <IndustryChecksView />
          : <RunsTable retentionDays={await planRetentionDays()} viewSwitch={<AuditViewSwitch view="runs" />} />}
    </Suspense>
  );
}
