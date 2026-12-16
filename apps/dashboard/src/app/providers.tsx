'use client';

import { useEffect } from 'react';
import { SessionProvider, useSession } from 'next-auth/react';
import type { Session } from 'next-auth';
import { notifyViewerZone, setViewerZone } from '@/lib/zone-time';
import { setPackStatusUser } from '@/lib/pack-status-shared';
import { OrgBaselineNoticeFor, OrgDepartmentNoticeFor, OrgNoticeFor } from '@/lib/org-notice-context';
import { BusinessCaseOn } from '@/lib/business-case-nav';

/** Names the signed-in user to the shared compliance status read, ahead of the pages' reads: a sign-out or another account drops it. */
function PackStatusUser() {
  const id = useSession().data?.user?.id ?? '';
  useEffect(() => { setPackStatusUser(id); }, [id]);
  return null;
}

/** `orgNoticeFor` / `orgBaselineFor` / `orgDepartmentFor`: the signed-in user's id when the org console / org baseline rules / departments are on (root layout), so the shell may ask for their notices. `businessCaseOn`: WR_ROI_NAV is on with the planner, so the nav offers Business case. */
export function Providers({ children, session, timeZone = null, orgNoticeFor = null, orgBaselineFor = null, orgDepartmentFor = null, businessCaseOn = false }: { children: React.ReactNode; session: Session | null; timeZone?: string | null; orgNoticeFor?: string | null; orgBaselineFor?: string | null; orgDepartmentFor?: string | null; businessCaseOn?: boolean }) {
  // The account's saved zone, set before any page below renders so every day
  // and time is in it from the first paint. Quiet here (telling subscribers
  // mid-render would update other components during render); they hear after
  // commit. Browser only: on the server the module is shared by every
  // request, so it must never hold one person's zone.
  if (typeof window !== 'undefined') setViewerZone(timeZone, { quiet: true });
  useEffect(() => { notifyViewerZone(); }, [timeZone]);
  return <SessionProvider session={session}><PackStatusUser /><OrgNoticeFor.Provider value={orgNoticeFor}><OrgBaselineNoticeFor.Provider value={orgBaselineFor}><OrgDepartmentNoticeFor.Provider value={orgDepartmentFor}><BusinessCaseOn.Provider value={businessCaseOn}>{children}</BusinessCaseOn.Provider></OrgDepartmentNoticeFor.Provider></OrgBaselineNoticeFor.Provider></OrgNoticeFor.Provider></SessionProvider>;
}
