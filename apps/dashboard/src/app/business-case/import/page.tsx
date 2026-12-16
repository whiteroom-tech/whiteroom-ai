import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { auth } from '@/auth';
import { AppShell } from '@/components/AppShell';
import { ThemedShell } from '@/components/ThemedShell';
import { ImportView } from '@/components/business-case/ImportView';
import { roiPlannerOn } from '@/lib/roi/flag';
import css from '@/components/business-case/business-case.module.css';

export const metadata: Metadata = { title: 'Save your business case', referrer: 'no-referrer' };
export const dynamic = 'force-dynamic';

/**
 * The calculator's hand-off (Agent ROI MVP §4). Open without a session: the numbers are in the
 * URL fragment, which the server never sees. The planner is on only where sign-up is public
 * Free (roiPlannerOn), so sign-in here can always create a Free account.
 */
export default async function BusinessCaseImportPage() {
  if (!roiPlannerOn()) notFound();
  const signedIn = !!(await auth().catch(() => null))?.user?.id;
  const view = <ImportView signedIn={signedIn} />;
  return signedIn
    ? <AppShell><div className={css.scroll}>{view}</div></AppShell>
    : <ThemedShell>{view}</ThemedShell>;
}
