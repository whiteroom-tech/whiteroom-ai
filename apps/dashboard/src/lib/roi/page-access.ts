import 'server-only';
import { notFound, redirect } from 'next/navigation';
import { auth } from '@/auth';
import { roiPlannerOn } from './flag';

/**
 * A business case page's gate: 404 while the planner is off, sign-in without a session (the
 * proxy sends a cookieless visit there first; this catches an expired or revoked one). Reads
 * the session only: never a fleet, a trial, billing or Stripe.
 */
export async function plannerPageUser(callbackPath: string): Promise<string> {
  if (!roiPlannerOn()) notFound();
  const userId = (await auth().catch(() => null))?.user?.id;
  if (!userId) redirect(`/sign-in?callbackUrl=${encodeURIComponent(callbackPath)}`);
  return userId;
}
