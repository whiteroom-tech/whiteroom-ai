'use server';

// The org baseline's one-time notice (spec Rev 2, decision O1; migration 025,
// org_console_notice kind 'baseline'): a member is told their org now sets
// rules on their fleets. As the console's notice (lib/org-console-notice.ts):
// reading changes nothing; it goes only on Got it. And a department's (kind
// 'department', department managers MVP §3.3), with WR_ORG_DEPARTMENTS on.

import { auth } from '@/auth';
import { orgBaselineOn } from '@/lib/org-baseline-flag';
import { orgDepartmentsOn } from '@/lib/org-departments-flag';
import { baselineNoticeFor, departmentNoticeFor, dismissNotice } from '@/lib/org-console-notice-store';

const signedIn = async () => (await auth().catch(() => null))?.user?.id ?? null;

/**
 * The org's name and its number of rules while this member has the notice to
 * see; 'none' when the server knows there's nothing (the flag is off, or no
 * notice), which the tab may remember; null when it can't tell. Never throws.
 */
export async function readOrgBaselineNotice(): Promise<{ orgName: string; rules: number } | 'none' | null> {
  if (!orgBaselineOn()) return 'none';
  const userId = await signedIn();
  if (!userId) return null;
  return baselineNoticeFor(userId).then((n) => n ?? 'none', () => null);
}

/** Got it: the signed-in member's baseline notice won't show again. Only ever their own row. True once recorded. */
export async function dismissOrgBaselineNotice(): Promise<boolean> {
  // As the read: with the flag off there's no notice to dismiss, so turning it on later still shows it.
  if (!orgBaselineOn()) return false;
  const userId = await signedIn();
  if (!userId) return false;
  return dismissNotice(userId, 'baseline').then(() => true, () => false);
}

export interface DepartmentNotice { department: string; managers: string[] }

/**
 * The member's department and who manages it while they have its notice to see; 'none' / null as readOrgBaselineNotice.
 * 'none' (which the tab remembers for the session) only when they have no notice at all. Null, not remembered, while
 * their department has no other manager yet: a manager marked later, or a move, shows on a later page load. Never throws.
 */
export async function readOrgDepartmentNotice(): Promise<DepartmentNotice | 'none' | null> {
  if (!orgBaselineOn() || !orgDepartmentsOn()) return 'none';
  const userId = await signedIn();
  if (!userId) return null;
  return departmentNoticeFor(userId).then((n) => (!n ? 'none' : n.managers.length ? n : null), () => null);
}

/** Got it on the department notice: shown again only once they're moved to another department. */
export async function dismissOrgDepartmentNotice(): Promise<boolean> {
  if (!orgBaselineOn() || !orgDepartmentsOn()) return false;
  const userId = await signedIn();
  if (!userId) return false;
  return dismissNotice(userId, 'department').then(() => true, () => false);
}
