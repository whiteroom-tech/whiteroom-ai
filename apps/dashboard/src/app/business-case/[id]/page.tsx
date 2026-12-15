import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { AppShell } from '@/components/AppShell';
import { PlanEditor } from '@/components/business-case/PlanEditor';
import { actualsView } from '@/lib/roi/actuals-view';
import { plannerPageUser } from '@/lib/roi/page-access';
import { getPlan, isPlanId } from '@/lib/roi/store';
import { ROUTES } from '@/lib/routes';

// The tab title stays generic: a plan's name is the person's own and stays out of history titles.
export const metadata: Metadata = { title: 'Business case' };
export const dynamic = 'force-dynamic';

/** One business case, the owner's only: any other id is 404 (Agent ROI MVP §5, §7). */
export default async function BusinessCasePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  // Back to this plan after sign-in. Only a well-formed id goes into the sign-in URL; it names
  // nothing without the owner's session.
  const userId = await plannerPageUser(isPlanId(id) ? `${ROUTES.businessCase}/${id}` : ROUTES.businessCase);
  const plan = await getPlan(userId, id);
  if (!plan) notFound();
  // Monthly actuals (WR_ROI_ACTUALS): null while off, and the page is as before.
  const actuals = await actualsView(userId, plan.id);
  return <AppShell><PlanEditor key={plan.id} plan={plan} actuals={actuals} /></AppShell>;
}
