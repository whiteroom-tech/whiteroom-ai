'use client';

// The org console's one-time notice (spec Rev 2, decision O1). Asks once per
// page load whether this member still has it to see (lib/org-console-notice.ts);
// Got it tells the server it was seen, so it doesn't come back.

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Banner, Button } from '@whiteroom/ui';
import { dismissOrgConsoleNotice, readOrgConsoleNotice } from '@/lib/org-console-notice';
import { ORG_SHARES } from '@/lib/org-console';
import { ROUTES } from '@/lib/routes';

// One ask per page load: the shell mounts again on each page, and the answer can't change.
let asked = false;

export function OrgConsoleNotice({ read = readOrgConsoleNotice, dismiss = dismissOrgConsoleNotice }: { read?: typeof readOrgConsoleNotice; dismiss?: typeof dismissOrgConsoleNotice }) {
  const [orgName, setOrgName] = useState<string | null>(null);
  useEffect(() => {
    if (asked) return;
    asked = true;
    read().then((n) => { if (n) setOrgName(n.orgName); }, () => {});
  }, [read]);
  if (!orgName) return null;
  return (
    <div style={{ padding: '12px 24px 0' }}>
      <Banner variant="info" actions={<Button variant="ghost" onClick={() => { setOrgName(null); void dismiss().catch(() => {}); }}>Got it</Button>}>
        {orgName}&apos;s owners and admins can now see {ORG_SHARES}. To stop sharing, <Link href={`${ROUTES.organization}?tab=people`}>leave the organization</Link>.
      </Banner>
    </div>
  );
}

/** For tests: lets the next mount ask again. */
export function resetOrgConsoleNoticeForTest() { asked = false; }
