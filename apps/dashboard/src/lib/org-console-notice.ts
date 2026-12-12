'use server';

// The org console's one-time notice (spec Rev 2, decision O1; migration 024).
// A member who was in an organization when the console arrived is told what
// its owners and admins can now see. Reading it changes nothing; it goes only
// when the member presses Got it, so a page that never showed it (a lost
// response, a navigation away) can't use it up. Two tabs may both show it
// until then: shown twice beats never shown.

import { auth } from '@/auth';
import { orgConsoleOn } from '@/lib/org-console';
import { dismissNotice, noticeFor } from '@/lib/org-console-notice-store';

const signedIn = async () => (await auth().catch(() => null))?.user?.id ?? null;

/** The org's name when this member still has the notice to see, or null. Never throws: no notice is the safe answer. */
export async function readOrgConsoleNotice(): Promise<{ orgName: string } | null> {
  if (!orgConsoleOn()) return null;
  const userId = await signedIn();
  if (!userId) return null;
  return noticeFor(userId).catch(() => null);
}

/** Got it: the signed-in member's notice won't show again. Only ever their own row. */
export async function dismissOrgConsoleNotice(): Promise<void> {
  const userId = await signedIn();
  if (userId) await dismissNotice(userId).catch(() => {});
}
