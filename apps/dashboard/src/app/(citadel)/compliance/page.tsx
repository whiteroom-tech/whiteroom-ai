import { Suspense } from 'react';
import type { Metadata } from 'next';
import { IndustryChecksView } from '@/components/audit/IndustryChecks';

export const metadata: Metadata = { title: 'Compliance checks' };

/** Compliance checks: each agent against the industry's checks, the reviews and sign-off. Old /runs?view=industry links redirect here. */
export default function CompliancePage() {
  return <Suspense><IndustryChecksView /></Suspense>;
}
