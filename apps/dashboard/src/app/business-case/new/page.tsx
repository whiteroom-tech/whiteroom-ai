import type { Metadata } from 'next';
import { AppShell } from '@/components/AppShell';
import { PlanEditor } from '@/components/business-case/PlanEditor';
import { plannerPageUser } from '@/lib/roi/page-access';
import { ROUTES } from '@/lib/routes';

export const metadata: Metadata = { title: 'New business case' };
export const dynamic = 'force-dynamic';

/** A blank business case: nothing is stored until Save. */
export default async function NewBusinessCasePage() {
  await plannerPageUser(ROUTES.businessCaseNew);
  return <AppShell><PlanEditor plan={null} /></AppShell>;
}
