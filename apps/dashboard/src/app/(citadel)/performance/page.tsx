import { Suspense } from 'react';
import { planRetentionDays } from '@/lib/plan-retention';
import { businessCaseMarker, linkedCaseMarkers } from '@/lib/roi/perf-marker';
import { PerformancePage } from './_components/PerformancePage';

// The plan's history length bounds the Custom range's date pickers, as on Runs. The business
// case row's marker is read here, once per page load, so the page never fetches it (ROI T10).
export default async function Page() {
  const [retentionDays, businessCase, linkedCases] = await Promise.all([planRetentionDays(), businessCaseMarker(), linkedCaseMarkers()]);
  return (
    <Suspense>
      <PerformancePage retentionDays={retentionDays} businessCase={businessCase} linkedCases={linkedCases} />
    </Suspense>
  );
}
