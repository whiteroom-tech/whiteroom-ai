import { Suspense } from 'react';
import { notFound } from 'next/navigation';
import { IndustryPreview } from './preview';

// Audit › Industry checks and one agent's review, with sample data. Local development only: 404 in production.
export const metadata = { title: 'Compliance checks preview' };

export default function Page() {
  if (process.env.NODE_ENV === 'production') notFound();
  return <Suspense><IndustryPreview /></Suspense>;
}
