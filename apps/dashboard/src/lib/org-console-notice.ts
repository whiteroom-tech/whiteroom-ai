'use server';

// The org console's one-time notice (spec Rev 2, decision O1; migration 024).
// A member who was in an organization when the console arrived is told what
// its owners and admins can now see. Reading it changes nothing; it goes only
// when the member presses Got it, so a page that never showed it (a lost
// response, a navigation away) can't use it up. Two tabs may both show it
// until then: shown twice beats never shown.

import { auth } from '@/auth';
import { orgConsoleOn } from '@/lib/org-console';
import { orgDepartmentsOn } from '@/lib/org-departments-flag';
import { dismissNotice, noticeFor } from '@/lib/org-console-notice-store';
import { orgAccess } from '@/lib/org-membership';

const signedIn = async () => (await auth().catch(() => null))?.user?.id ?? null;

/**
 * The org's name when this member still has the notice to see; 'none' when
 * the server knows there's nothing to show (the console is off, or this
 * signed-in member has no notice), which the tab may remember; null when it
 * can't tell (signed out, or the read failed), which it mustn't. Never throws.
 */
export async function readOrgConsoleNotice(): Promise<{ orgName: string; departments?: true } | 'none' | null> {
  if (!orgConsoleOn()) return 'none';
  const userId = await signedIn();
  if (!userId) return null;
  // `departments`: their department's manager sees them too (department managers MVP §3.3); only said to someone in one.
  try {
    const n = await noticeFor(userId);
    if (!n) return 'none';
    return orgDepartmentsOn() && (await orgAccess(userId))?.department ? { ...n, departments: true } : n;
  } catch {
    return null;
  }
}

/** Got it: the signed-in member's notice won't show again. Only ever their own row. True once the server has recorded it. */
export async function dismissOrgConsoleNotice(): Promise<boolean> {
  const userId = await signedIn();
  if (!userId) return false;
  return dismissNotice(userId).then(() => true, () => false);
}
