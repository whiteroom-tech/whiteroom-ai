'use client';

// The org console's one-time notice (spec Rev 2, decision O1). Asks once per
// page load whether this member still has it to see (lib/org-console-notice.ts);
// Got it tells the server it was seen, so it doesn't come back.

import { useContext } from 'react';
import Link from 'next/link';
import { Banner, Button } from '@whiteroom/ui';
import { dismissOrgConsoleNotice, readOrgConsoleNotice } from '@/lib/org-console-notice';
import { DEPARTMENT_VIEWERS, ORG_SHARES } from '@/lib/org-console';
import { ROUTES } from '@/lib/routes';
import { OrgNoticeFor } from '@/lib/org-notice-context';
import { clearNoNoticeMemo } from '@/lib/org-console-notice-memo';
import { forgetNoticeAnswer, useOneTimeNotice } from './useOneTimeNotice';

export function OrgConsoleNotice({ read = readOrgConsoleNotice, dismiss = dismissOrgConsoleNotice }: { read?: typeof readOrgConsoleNotice; dismiss?: typeof dismissOrgConsoleNotice }) {
  const [notice, gotIt] = useOneTimeNotice('console', useContext(OrgNoticeFor), read, dismiss);
  if (!notice) return null;
  return (
    <div style={{ padding: '12px 24px 0' }}>
      <Banner variant="info" actions={<Button variant="ghost" onClick={gotIt}>Got it</Button>}>
        {notice.departments ? <>In {notice.orgName}, {DEPARTMENT_VIEWERS}</> : <>{notice.orgName}&apos;s owners and admins</>} can now see {ORG_SHARES}. To stop sharing, <Link href={`${ROUTES.organization}?tab=people`}>leave the organization</Link>.
      </Banner>
    </div>
  );
}

/** For tests: lets the next mount ask again. */
export function resetOrgConsoleNoticeForTest() { forgetNoticeAnswer('console'); clearNoNoticeMemo(); }
