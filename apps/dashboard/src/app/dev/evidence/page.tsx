import { Suspense } from 'react';
import { notFound } from 'next/navigation';
import { EvidencePreview } from './preview';

// Compliance checks › SOC 2, with sample data. Local development only: 404 in production.
export const metadata = { title: 'SOC 2 evidence preview' };

export default function Page() {
  if (process.env.NODE_ENV === 'production') notFound();
  return <Suspense><EvidencePreview /></Suspense>;
}
