import { notFound } from 'next/navigation';
import { BusinessCasePreview } from './preview';
import { BUSINESS_CASE_STATES, type BusinessCaseState } from './states';

// Business cases (Agent ROI MVP §5) with made-up plans. Local development only: 404 in production.
// ?state= plan (default), new, list, empty, import, import-nothing, import-signed-out, sandbox,
// actuals-new (not tracking yet), actuals (two months), actuals-partial (quality fell, partial cost), actuals-lost.
export const metadata = { title: 'Business case preview' };

export default async function Page({ searchParams }: { searchParams: Promise<{ state?: string }> }) {
  if (process.env.NODE_ENV === 'production') notFound();
  const { state } = await searchParams;
  const known = BUSINESS_CASE_STATES.find((s) => s === state) ?? 'plan';
  return <BusinessCasePreview state={known as BusinessCaseState} />;
}
