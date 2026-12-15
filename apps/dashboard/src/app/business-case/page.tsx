import type { Metadata } from 'next';
import { AppShell } from '@/components/AppShell';
import { PlanList } from '@/components/business-case/PlanList';
import { plannerPageUser } from '@/lib/roi/page-access';
import { summarize } from '@/lib/roi/results';
import { listPlans } from '@/lib/roi/store';
import { MAX_PLANS_PER_USER } from '@/lib/roi/plan';
import { ROUTES } from '@/lib/routes';

export const metadata: Metadata = { title: 'My business cases' };
export const dynamic = 'force-dynamic';

/** /business-case: the person's own business cases (Agent ROI MVP §5). No fleet needed. */
export default async function BusinessCasesPage() {
  const userId = await plannerPageUser(ROUTES.businessCase);
  const { plans } = await listPlans(userId, { limit: MAX_PLANS_PER_USER });
  return <AppShell><PlanList plans={plans.map((p) => ({ ...p, summary: p.unreadable ? null : summarize(p) }))} /></AppShell>;
}
