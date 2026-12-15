import { cookies } from 'next/headers';
import { FREE_INVITE_COOKIE, verifyInviteCookie } from '@/lib/free-invite';
import { freePlanMode } from '@/lib/plans';
import { ROUTES } from '@/lib/routes';
import { roiPlannerOn } from '@/lib/roi/flag';
import { SignInView } from './sign-in-view';

/**
 * With FREE_PLAN off this renders exactly today's page and reads nothing.
 * Otherwise it works out whether a sign-up here would be Free (public, or
 * invite with a valid invite cookie from /sign-in?free=<code>) for the
 * subtitle (spec §6), and lands every sign-in on / so a Free account,
 * new or returning, goes to Sandbox (app/page.tsx).
 *
 * Coming from the business case import (Agent ROI MVP §4.5), with the planner
 * on, the subtitle says the sign-in saves the business case instead. Only the
 * words change: where the sign-in lands is still decided by callback-url.ts.
 */
export default async function SignInPage(props?: { searchParams?: Promise<Record<string, string | string[] | undefined>> }) {
  const callback = (await props?.searchParams)?.callbackUrl;
  const forBusinessCase = callback === ROUTES.businessCaseImport && roiPlannerOn();
  const mode = freePlanMode();
  // Off: the planner is off too (it needs public Free sign-up), so the usual line.
  if (mode === 'off') return <SignInView />;
  const freeSignUp = mode === 'public' || verifyInviteCookie((await cookies()).get(FREE_INVITE_COOKIE)?.value);
  return forBusinessCase
    ? <SignInView freeSignUp={freeSignUp} landOnRoot forBusinessCase />
    : <SignInView freeSignUp={freeSignUp} landOnRoot />;
}
