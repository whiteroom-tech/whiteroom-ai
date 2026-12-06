import { Suspense } from 'react';
import { notFound } from 'next/navigation';
import { DataRiskPreview } from './preview';

// Data and Risk with sample data. Local development only: 404 in production.
export const metadata = { title: 'Data and Risk preview' };

export default function Page() {
  if (process.env.NODE_ENV === 'production') notFound();
  return <Suspense><DataRiskPreview /></Suspense>;
}
