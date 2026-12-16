import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { auth } from '@/auth';
import { AppShell } from '@/components/AppShell';
import { ThemedShell } from '@/components/ThemedShell';
import { ImportView } from '@/components/business-case/ImportView';
import { roiPlannerOn } from '@/lib/roi/flag';
import { freePlanMode } from '@/lib/plans';
import css from '@/components/business-case/business-case.module.css';

export const metadata: Metadata = { title: 'Save your business case', referrer: 'no-referrer' };
export const dynamic = 'force-dynamic';

/**
 * The calculator's hand-off (Agent ROI MVP §4). Open without a session: the numbers are in the
 * URL fragment, which the server never sees. Sign-up is offered only where a new account would
 * start on Free without an invite (FREE_PLAN=public, what signUpIsFree() answers with no invite
 * cookie); anywhere else a new sign-up could start a trial, so the page keeps to existing
 * accounts and offers Download.
 */
export default async function BusinessCaseImportPage() {
  if (!roiPlannerOn()) notFound();
  const signedIn = !!(await auth().catch(() => null))?.user?.id;
  const view = <ImportView signedIn={signedIn} signUpOpen={freePlanMode() === 'public'} />;
  return signedIn
    ? <AppShell><div className={css.scroll}>{view}</div></AppShell>
    : <ThemedShell>{view}</ThemedShell>;
}
