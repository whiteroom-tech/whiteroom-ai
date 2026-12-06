import { Suspense } from 'react';
import type { Metadata } from 'next';
import { DataRiskView } from '@/components/data-risk/DataRiskView';

export const metadata: Metadata = { title: 'Data and Risk' };

/** Data and Risk: what each agent touches, the owner's risk rating beside WhiteRoom's suggestion, and the gap. Owners only. */
export default function DataRiskPage() {
  return <Suspense><DataRiskView /></Suspense>;
}
