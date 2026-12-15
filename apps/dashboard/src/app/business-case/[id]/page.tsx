import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { AppShell } from '@/components/AppShell';
import { PlanEditor } from '@/components/business-case/PlanEditor';
import { plannerPageUser } from '@/lib/roi/page-access';
import { getPlan } from '@/lib/roi/store';
import { ROUTES } from '@/lib/routes';

// The tab title stays generic: a plan's name is the person's own and stays out of history titles.
export const metadata: Metadata = { title: 'Business case' };
export const dynamic = 'force-dynamic';

/** One business case, the owner's only: any other id is 404 (Agent ROI MVP §5, §7). */
export default async function BusinessCasePage({ params }: { params: Promise<{ id: string }> }) {
  const userId = await plannerPageUser(ROUTES.businessCase);
  const plan = await getPlan(userId, (await params).id);
  if (!plan) notFound();
  return <AppShell><PlanEditor key={plan.id} plan={plan} /></AppShell>;
}
